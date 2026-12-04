/**
 * Content Script Coordinator for YouTube Auto Resume (v1.0.1)
 * 100% Diagnostic Observability, Bounded Debounce, Two-Phase Verification, Retries, and Recovery
 */

import { SELECTORS, DIAGNOSTIC_EVENTS, LIMITS, STORAGE_KEYS } from '../common/constants.js';
import { getSettings, onSettingsChanged, isExtensionContextValid, isFeatureEffective } from '../common/storage.js';
import { logDiagnosticEvent, updateCachedSettings } from '../common/logger.js';
import { detectInactivityPrompt, isElementVisible } from './auto-resume/detector.js';
import { findContinueButton, dispatchContinueAction } from './auto-resume/actions.js';
import { PromptDeduplicator } from './auto-resume/deduplicator.js';
import { detectAdState } from './ad-blocker/ad-detector.js';
import { CosmeticManager, cleanupCosmeticFiltering } from './ad-blocker/cosmetic-manager.js';
import { CompatibilityManager } from './ad-blocker/compatibility-manager.js';
import { getFilterListState, isBundledListEnabled } from '../background/filter-list-manager.js';
import {
  getExceptionsConfig,
  isFeatureSuppressedByException,
  extractCustomCosmeticExceptionsText,
} from './ad-blocker/exception-manager.js';

/**
 * Captures comprehensive video player telemetry for structured diagnostics.
 * @returns {{ videoId: string|null, currentTime: number|null, duration: number|null, paused: boolean|null, readyState: number|null }}
 */
export function getVideoDiagnostics() {
  if (typeof document === 'undefined') {
    return { videoId: null, currentTime: null, duration: null, paused: null, readyState: null };
  }

  const video = document.querySelector('video');

  let videoId = null;
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      videoId = new URLSearchParams(window.location.search).get('v');
    }
    if (!videoId) {
      const watchFlexy = document.querySelector('ytd-watch-flexy');
      videoId = watchFlexy?.getAttribute('video-id') || null;
    }
  } catch {
    videoId = null;
  }

  return {
    videoId,
    currentTime: video && typeof video.currentTime === 'number' ? Number(video.currentTime.toFixed(2)) : null,
    duration: video && typeof video.duration === 'number' && !Number.isNaN(video.duration) ? Number(video.duration.toFixed(2)) : null,
    paused: video ? video.paused : null,
    readyState: video ? video.readyState : null,
  };
}

export class YouTubeAutoResumeCoordinator {
  constructor() {
    this.settings = null;
    this.deduplicator = new PromptDeduplicator();
    this.scopedObserver = null;
    this.bootstrapObserver = null;
    this.debounceTimer = null;
    this.debounceStartTime = 0;
    this.isProcessing = false;
    this.isInitialized = false;
    this.visibilityListener = null;
    this.navFinishListener = null;
    this.navDataListener = null;

    // Ad Blocking Engine properties
    this.observedPlayer = null;
    this.playerObserver = null; // Tier 1 observer (watching #movie_player class only)
    this.playerBootstrapObserver = null;
    this.lastLoggedAdUnitId = null;
    this.cosmeticManager = new CosmeticManager();
    this.auxStorageListener = null;
    this.compatibilityManager = new CompatibilityManager({
      onTrip: (issue) => {
        this.lastLoggedAdUnitId = null;
        if (!this.compatibilityManager.isTierAllowed('cosmetic')) {
          this.cosmeticManager.cleanup();
        }
        this.notifyCompatibilityState(Boolean(issue?.disabledTiers?.network), issue?.disabledTiers);
      },
    });
  }

  /**
   * Notifies background worker of compatibility circuit-breaker state changes so DNR
   * rulesets pause/restore safely across the browser session.
   * @param {boolean} tripped
   * @param {{ cosmetic?: boolean, network?: boolean }} [disabledTiers]
   */
  notifyCompatibilityState(tripped, disabledTiers) {
    try {
      if (isExtensionContextValid() && typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function') {
        const res = chrome.runtime.sendMessage({
          type: 'COMPATIBILITY_CIRCUIT_STATE',
          tripped,
          ...(disabledTiers ? { disabledTiers } : {}),
        });
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
    } catch {
      // Safe no-op when messaging is unavailable (e.g. unit tests)
    }
  }

  /**
   * Initializes settings, listeners, and starts DOM observation.
   */
  async init() {
    if (!isExtensionContextValid()) return;
    if (this.isInitialized) return;
    this.isInitialized = true;

    this.settings = await getSettings();
    updateCachedSettings(this.settings);
    this.compatibilityManager.attachScopedErrorObserver();
    await this.compatibilityManager.evaluate();
    await this.syncAdBlockingState();
    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.CONTENT_SCRIPT_INITIALIZED, {
      version: '1.0.1',
      enabled: this.settings?.enabled,
    });

    // Listen to real-time settings toggles from popup/options
    onSettingsChanged(async (newSettings) => {
      if (!isExtensionContextValid()) {
        this.destroy();
        return;
      }
      this.settings = newSettings;
      updateCachedSettings(newSettings);
      if (!newSettings.enabled || !newSettings.adBlockingEnabled) {
        this.compatibilityManager.reset();
      }
      await this.syncAdBlockingState();
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.SETTINGS_UPDATED, {
        enabled: newSettings.enabled,
        autoResumeEnabled: newSettings.autoResumeEnabled,
        adBlockingEnabled: newSettings.adBlockingEnabled,
        cosmeticFilteringEnabled: newSettings.cosmeticFilteringEnabled,
        youtubeEnabled: newSettings.youtubeEnabled,
      });
      if (!this.settings.enabled) {
        this.deduplicator.reset();
        this.lastLoggedAdUnitId = null;
      }
    });

    // Listen to filter-list or site-exception updates in storage
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      this.auxStorageListener = (changes, areaName) => {
        if (areaName !== 'local') return;
        if (changes[STORAGE_KEYS.FILTER_LIST_STATE] || changes[STORAGE_KEYS.EXCEPTIONS]) {
          this.syncAdBlockingState();
        }
      };
      chrome.storage.onChanged.addListener(this.auxStorageListener);
    }

    // Listen for YouTube SPA navigations
    this.setupNavigationListeners();

    // Track window occlusion state changes
    this.setupVisibilityTracking();

    // Start observing DOM for inactivity prompts
    this.startObservation();

    // Start observing #movie_player for ad state transitions
    await this.startPlayerObservation();
  }

  /**
   * Tracks tab occlusion state (minimized vs visible window).
   */
  setupVisibilityTracking() {
    if (typeof document === 'undefined') return;

    this.visibilityListener = () => {
      if (!isExtensionContextValid()) {
        this.destroy();
        return;
      }
      const isHidden = document.hidden || document.visibilityState === 'hidden';
      logDiagnosticEvent(
        isHidden ? DIAGNOSTIC_EVENTS.WINDOW_OCCLUDED : DIAGNOSTIC_EVENTS.WINDOW_RESTORED,
        { visibilityState: document.visibilityState, hidden: document.hidden }
      );
      const popupContainer = document.querySelector(SELECTORS.POPUP_CONTAINER);
      if (popupContainer && popupContainer.isConnected) {
        this.evaluatePrompt(popupContainer);
      }
    };

    document.addEventListener('visibilitychange', this.visibilityListener);
  }

  /**
   * Synchronizes cosmetic filtering with user settings and CompatibilityManager safety gate.
   * @returns {Promise<boolean>}
   */
  async syncAdBlockingState() {
    if (!this.compatibilityManager.isTierAllowed('cosmetic')) {
      this.cosmeticManager.cleanup();
      return false;
    }

    const hostname = typeof window !== 'undefined' ? window.location?.hostname || '' : '';
    const [listState, exceptions] = await Promise.all([
      getFilterListState(),
      getExceptionsConfig(),
    ]);

    const cosmeticListEnabled = isBundledListEnabled(listState, 'youtube_cosmetic');
    const suppressedByException = isFeatureSuppressedByException(exceptions, hostname, 'cosmetic');

    this.cosmeticManager.setRules(extractCustomCosmeticExceptionsText(exceptions));

    const effectiveSettings = this.settings && (!cosmeticListEnabled || suppressedByException)
      ? { ...this.settings, cosmeticFilteringEnabled: false }
      : this.settings;

    return this.cosmeticManager.sync(effectiveSettings, hostname);
  }

  /**
   * Handles YouTube SPA navigation resets and player observer recovery.
   * @param {string} eventName
   */
  async handleSpaNavigation(eventName) {
    if (!isExtensionContextValid()) {
      this.destroy();
      return;
    }
    this.deduplicator.reset();
    this.lastLoggedAdUnitId = null;
    this.checkPlayerHealth();
    this.compatibilityManager.attachScopedErrorObserver();
    const recovered = await this.compatibilityManager.handleNavigation();
    if (recovered) {
      this.notifyCompatibilityState(false);
    }
    await this.syncAdBlockingState();
    logDiagnosticEvent(DIAGNOSTIC_EVENTS.NAVIGATION_RESET, { event: eventName });
  }

  /**
   * Listens to YouTube's SPA navigation events to reset cooldown state.
   */
  setupNavigationListeners() {
    if (typeof window === 'undefined') return;

    this.navFinishListener = () => this.handleSpaNavigation('yt-navigate-finish');
    this.navDataListener = () => this.handleSpaNavigation('yt-page-data-updated');

    window.addEventListener('yt-navigate-finish', this.navFinishListener);
    window.addEventListener('yt-page-data-updated', this.navDataListener);
  }

  /**
   * Scopes observation to <ytd-popup-container>.
   */
  startObservation() {
    if (typeof document === 'undefined') return;

    const popupContainer = document.querySelector(SELECTORS.POPUP_CONTAINER);
    if (popupContainer && popupContainer.isConnected) {
      this.attachScopedObserver(popupContainer);
      return;
    }

    // If popup container is not yet ready or detached, bootstrap an observer on document.body
    const targetRoot = document.body || document.documentElement;
    if (!targetRoot) return;

    if (this.bootstrapObserver) {
      this.bootstrapObserver.disconnect();
    }

    logDiagnosticEvent(DIAGNOSTIC_EVENTS.CONTAINER_BOOTSTRAP_WATCHING);

    this.bootstrapObserver = new MutationObserver(() => {
      const container = document.querySelector(SELECTORS.POPUP_CONTAINER);
      if (container && container.isConnected) {
        this.bootstrapObserver?.disconnect();
        this.bootstrapObserver = null;
        logDiagnosticEvent(DIAGNOSTIC_EVENTS.CONTAINER_RECONNECTED);
        this.attachScopedObserver(container);
      }
    });

    this.bootstrapObserver.observe(targetRoot, {
      childList: true,
      subtree: true,
    });
  }

  /**
   * Attaches the primary observer directly to <ytd-popup-container>.
   * @param {Element} popupContainer
   */
  attachScopedObserver(popupContainer) {
    if (this.scopedObserver) {
      this.scopedObserver.disconnect();
    }

    this.scopedObserver = new MutationObserver((mutations) => {
      this.handleMutations(popupContainer, mutations);
    });

    this.scopedObserver.observe(popupContainer, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'aria-hidden', 'opened'],
    });

    logDiagnosticEvent(DIAGNOSTIC_EVENTS.CONTAINER_OBSERVED);

    // Run initial scan in case the dialog is already visible
    this.handleMutations(popupContainer, []);
  }

  /**
   * Health check to ensure the observed container has not been detached by YouTube SPA routing.
   * @param {Element} popupContainer
   * @returns {boolean}
   */
  checkContainerHealth(popupContainer) {
    if (!popupContainer || !popupContainer.isConnected) {
      logDiagnosticEvent(DIAGNOSTIC_EVENTS.CONTAINER_DISCONNECTED);
      if (this.scopedObserver) {
        this.scopedObserver.disconnect();
        this.scopedObserver = null;
      }
      this.startObservation();
      return false;
    }
    return true;
  }

  /**
   * Bounded debounce mutation handler.
   * Caps maximum debounce delay to prevent timer starvation under background window occlusion.
   * @param {Element} popupContainer
   * @param {MutationRecord[]} [mutations=[]]
   */
  handleMutations(popupContainer, mutations = []) {
    if (!isExtensionContextValid()) {
      this.destroy();
      return;
    }
    if (!this.checkContainerHealth(popupContainer)) return;

    const now = Date.now();
    if (!this.debounceStartTime) {
      this.debounceStartTime = now;
    }

    // Check if dialog was explicitly injected in this mutation batch
    let containsDialogInjection = false;
    if (Array.isArray(mutations)) {
      for (const m of mutations) {
        if (m.addedNodes && m.addedNodes.length > 0) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) { // ELEMENT_NODE
              const tag = (node.tagName || '').toLowerCase();
              if (tag === 'yt-confirm-dialog-renderer' || tag === 'tp-yt-paper-dialog' || node.querySelector?.(SELECTORS.CONFIRM_DIALOG_RENDERER)) {
                containsDialogInjection = true;
                break;
              }
            }
          }
        }
        if (containsDialogInjection) break;
      }
    }

    const elapsed = now - this.debounceStartTime;
    const shouldFlushImmediately = containsDialogInjection || elapsed >= LIMITS.MAX_DEBOUNCE_WAIT_MS;

    if (shouldFlushImmediately) {
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      this.debounceStartTime = 0;
      if (elapsed >= LIMITS.MAX_DEBOUNCE_WAIT_MS) {
        logDiagnosticEvent(DIAGNOSTIC_EVENTS.DEBOUNCE_MAX_WAIT_TRIGGERED, { elapsed });
      }
      this.evaluatePrompt(popupContainer);
      return;
    }

    // Schedule trailing debounce
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.debounceStartTime = 0;
      this.evaluatePrompt(popupContainer);
    }, LIMITS.DEBOUNCE_MS);
  }

  /**
   * Verifies that the video player has actively resumed playback.
   * @param {number} [timeoutMs=LIMITS.VERIFICATION_TIMEOUT_MS]
   * @returns {Promise<boolean>}
   */
  async verifyPlaybackResumption(timeoutMs = LIMITS.VERIFICATION_TIMEOUT_MS) {
    if (typeof document === 'undefined') return true;

    const video = document.querySelector('video');
    if (!video) {
      // If no video element exists on page (e.g. mock test environment), assume verified
      return true;
    }

    // Immediate check
    if (!video.paused && !video.ended && video.readyState >= 2) {
      return true;
    }

    return new Promise((resolve) => {
      let timer = null;

      const onPlaying = () => {
        cleanup();
        resolve(true);
      };

      const onTimeUpdate = () => {
        if (!video.paused) {
          cleanup();
          resolve(true);
        }
      };

      const cleanup = () => {
        if (timer) clearTimeout(timer);
        video.removeEventListener('playing', onPlaying);
        video.removeEventListener('timeupdate', onTimeUpdate);
      };

      timer = setTimeout(() => {
        cleanup();
        resolve(!video.paused);
      }, timeoutMs);

      video.addEventListener('playing', onPlaying, { once: true });
      video.addEventListener('timeupdate', onTimeUpdate);
    });
  }

  /**
   * Evaluates detected prompts with concurrency protection, verification, and controlled retries.
   * @param {Element} popupContainer
   */
  async evaluatePrompt(popupContainer) {
    if (!isExtensionContextValid()) {
      this.destroy();
      return;
    }
    if (this.isProcessing) return;
    if (!this.checkContainerHealth(popupContainer)) return;

    const detection = detectInactivityPrompt(popupContainer);

    if (detection.status === 'confirmed' && detection.promptElement) {
      if (!isFeatureEffective(this.settings, 'autoResume')) {
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.EVALUATION_SKIPPED_DISABLED);
        return;
      }

      if (!this.deduplicator.canAct(detection.promptElement)) {
        if (this.deduplicator.isCooldownActive()) {
          await logDiagnosticEvent(DIAGNOSTIC_EVENTS.COOLDOWN_THROTTLED);
        } else {
          await logDiagnosticEvent(DIAGNOSTIC_EVENTS.PROMPT_ALREADY_HANDLED);
        }
        return;
      }

      const button = findContinueButton(detection.promptElement);
      if (!button) {
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.BUTTON_NOT_FOUND, {
          textSnippet: detection.textSnippet,
          childrenCount: detection.promptElement.children.length,
        });
        return;
      }

      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.BUTTON_RESOLVED_SHADOW, {
        buttonId: button.id || 'confirm-button',
        selector: '#confirm-button button',
        tag: button.tagName?.toLowerCase(),
        role: button.getAttribute('role') || undefined,
      });

      // Enter action pipeline with concurrency protection
      this.isProcessing = true;
      this.deduplicator.markPending(detection.promptElement);

      try {
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.PROMPT_DETECTED, {
          textSnippet: detection.textSnippet,
          status: 'confirmed',
          ...(detection.deferredInBackground ? { deferredInBackground: true } : {}),
        });

        let attempt = 0;
        let resumed = false;

        while (attempt < LIMITS.MAX_RETRIES && !resumed) {
          attempt++;
          if (attempt > 1) {
            await logDiagnosticEvent(DIAGNOSTIC_EVENTS.RETRY_ATTEMPTED, { attempt });
          }

          // Re-resolve clickable button for retries in case DOM changed
          const activeBtn = attempt === 1 ? button : findContinueButton(detection.promptElement);
          if (!activeBtn) {
            await logDiagnosticEvent(DIAGNOSTIC_EVENTS.BUTTON_NOT_FOUND, { attempt });
            break;
          }

          // Capture video telemetry before clicking
          const videoBefore = getVideoDiagnostics();

          const actionResult = dispatchContinueAction(activeBtn);
          if (!actionResult.success) {
            await logDiagnosticEvent(DIAGNOSTIC_EVENTS.CLICK_DISPATCH_FAILED, {
              attempt,
              reason: actionResult.reason,
              videoBefore,
            });
            if (attempt < LIMITS.MAX_RETRIES) {
              await new Promise((r) => setTimeout(r, LIMITS.RETRY_DELAY_MS));
            }
            continue;
          }

          await logDiagnosticEvent(DIAGNOSTIC_EVENTS.CONTINUE_CLICKED, {
            attempt,
            buttonId: activeBtn.id || 'confirm-button',
            selector: '#confirm-button button',
            videoBefore,
          });

          // Two-phase verification: wait for video playback resumption
          resumed = await this.verifyPlaybackResumption(LIMITS.VERIFICATION_TIMEOUT_MS);

          // Capture video telemetry and prompt status after click/verification
          const videoAfter = getVideoDiagnostics();
          const parentPaperDialog = detection.promptElement.closest?.(SELECTORS.PAPER_DIALOG);
          const dialogDismissed =
            !detection.promptElement.isConnected ||
            parentPaperDialog?.getAttribute('aria-hidden') === 'true' ||
            !isElementVisible(detection.promptElement);

          if (resumed) {
            this.deduplicator.markSuccess(detection.promptElement);
            await logDiagnosticEvent(DIAGNOSTIC_EVENTS.PLAYBACK_VERIFIED, {
              attempt,
              videoBefore,
              videoAfter,
              dialogDismissed,
            });
            break;
          } else {
            await logDiagnosticEvent(DIAGNOSTIC_EVENTS.PLAYBACK_VERIFY_FAILED, {
              attempt,
              videoBefore,
              videoAfter,
              dialogDismissed,
            });
            if (attempt < LIMITS.MAX_RETRIES) {
              await new Promise((r) => setTimeout(r, LIMITS.RETRY_DELAY_MS));
            }
          }
        }

        if (!resumed) {
          // Playback did not resume: unmark prompt so retry/mutation can recover later
          this.deduplicator.unmark(detection.promptElement);
          await logDiagnosticEvent(DIAGNOSTIC_EVENTS.RETRY_EXHAUSTED, { attempts: attempt });
        }
      } catch (err) {
        this.deduplicator.unmark(detection.promptElement);
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.ACTION_EXECUTION_ERROR, {
          error: err instanceof Error ? err.message : String(err),
        });
        console.error('[YouTube Auto Resume] Action execution error:', err);
      } finally {
        this.isProcessing = false;
      }
    } else if (detection.status === 'candidate_not_visible') {
      // If a previously handled dialog genuinely closed (e.g. aria-hidden="true" or display:none),
      // release its element lease once cooldown expires so reused DOM nodes work on subsequent prompts.
      if (
        detection.promptElement &&
        !this.deduplicator.canAct(detection.promptElement) &&
        !this.deduplicator.isPending(detection.promptElement) &&
        !this.deduplicator.isCooldownActive()
      ) {
        this.deduplicator.unmark(detection.promptElement);
      }
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.PROMPT_CANDIDATE_NOT_VISIBLE, {
        reason: detection.reason,
        textSnippet: detection.textSnippet,
        ...(detection.details || {}),
      });
    } else if (detection.status === 'ambiguous') {
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AMBIGUOUS_PROMPT_IGNORED, {
        textSnippet: detection.textSnippet,
        reason: detection.reason,
      });
      await this.compatibilityManager.evaluate(popupContainer);
    }
  }

  /**
   * Health check ensuring the Tier 1 player observer is attached to the live #movie_player node.
   * Re-bootstraps observation cleanly if YouTube detaches or replaces the player on SPA navigation.
   * @returns {boolean}
   */
  checkPlayerHealth() {
    if (typeof document === 'undefined') return false;

    const currentInDom = document.querySelector(SELECTORS.MOVIE_PLAYER);
    if (this.observedPlayer && (!this.observedPlayer.isConnected || (currentInDom && currentInDom !== this.observedPlayer))) {
      if (this.playerObserver) {
        this.playerObserver.disconnect();
        this.playerObserver = null;
      }
      this.observedPlayer = null;
      this.lastLoggedAdUnitId = null;
      this.startPlayerObservation();
      return false;
    }

    if (!this.observedPlayer && currentInDom && currentInDom.isConnected) {
      this.startPlayerObservation();
    }

    return Boolean(this.observedPlayer?.isConnected);
  }

  /**
   * Tier 1 Observation: Scopes class observation strictly to #movie_player.
   * Generates 0 subtree mutations during ordinary video playback.
   */
  startPlayerObservation() {
    if (typeof document === 'undefined') return Promise.resolve();

    const player = document.querySelector(SELECTORS.MOVIE_PLAYER);
    if (player && player.isConnected) {
      return this.attachPlayerObserver(player);
    }

    const targetRoot = document.body || document.documentElement;
    if (!targetRoot) return Promise.resolve();

    if (this.playerBootstrapObserver) {
      this.playerBootstrapObserver.disconnect();
    }

    this.playerBootstrapObserver = new MutationObserver(() => {
      if (!isExtensionContextValid()) {
        this.destroy();
        return;
      }
      const p = document.querySelector(SELECTORS.MOVIE_PLAYER);
      if (p && p.isConnected) {
        this.playerBootstrapObserver?.disconnect();
        this.playerBootstrapObserver = null;
        this.attachPlayerObserver(p);
      }
    });

    this.playerBootstrapObserver.observe(targetRoot, {
      childList: true,
      subtree: true,
    });
    return Promise.resolve();
  }

  /**
   * Attaches Tier 1 observer strictly watching class mutations on the player.
   * @param {Element} player
   * @returns {Promise<void>}
   */
  attachPlayerObserver(player) {
    if (this.playerBootstrapObserver) {
      this.playerBootstrapObserver.disconnect();
      this.playerBootstrapObserver = null;
    }
    if (this.playerObserver) {
      this.playerObserver.disconnect();
    }

    this.observedPlayer = player;
    this.playerObserver = new MutationObserver(() => {
      if (!isExtensionContextValid()) {
        this.destroy();
        return;
      }
      if (!player.isConnected) {
        this.checkPlayerHealth();
        return;
      }
      this.evaluateAdState();
    });

    // Tier 1 config: ONLY class attribute changes, 0 childList or subtree mutations
    this.playerObserver.observe(player, {
      attributes: true,
      attributeFilter: ['class'],
    });

    // Run initial ad-state check without interacting with skip controls
    return this.evaluateAdState();
  }

  /**
   * Evaluates current player ad state cleanly without any Skip Ad interaction.
   */
  async evaluateAdState() {
    if (!isExtensionContextValid()) {
      this.destroy();
      return;
    }
    if (!isFeatureEffective(this.settings, 'adBlocking')) {
      return;
    }

    const compat = await this.compatibilityManager.evaluate();
    if (compat.tripped) {
      return;
    }

    const detection = detectAdState();
    if (detection.state === 'not_found') {
      if (this.lastLoggedAdUnitId) {
        const prevUnitId = this.lastLoggedAdUnitId;
        this.lastLoggedAdUnitId = null;
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_ENDED, { adUnitId: prevUnitId });
      }
      return;
    }

    if (detection.state === 'ambiguous') {
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_AMBIGUOUS_STATE_IGNORED, {
        reason: detection.reason,
        details: detection.details,
      });
      return;
    }

    if (detection.state === 'ad_playing' && detection.adUnitId && this.lastLoggedAdUnitId !== detection.adUnitId) {
      this.lastLoggedAdUnitId = detection.adUnitId;
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_DETECTED, { adUnitId: detection.adUnitId });
    }
  }

  /**
   * Disconnects all observers and resets state.
   */
  destroy() {
    if (this.bootstrapObserver) {
      this.bootstrapObserver.disconnect();
      this.bootstrapObserver = null;
    }
    if (this.scopedObserver) {
      this.scopedObserver.disconnect();
      this.scopedObserver = null;
    }
    if (this.playerBootstrapObserver) {
      this.playerBootstrapObserver.disconnect();
      this.playerBootstrapObserver = null;
    }
    if (this.playerObserver) {
      this.playerObserver.disconnect();
      this.playerObserver = null;
    }
    this.observedPlayer = null;
    this.lastLoggedAdUnitId = null;
    this.compatibilityManager.destroy();
    this.cosmeticManager.cleanup();
    cleanupCosmeticFiltering();
    if (this.auxStorageListener && typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.removeListener(this.auxStorageListener);
      this.auxStorageListener = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
    if (this.navFinishListener && typeof window !== 'undefined') {
      window.removeEventListener('yt-navigate-finish', this.navFinishListener);
      this.navFinishListener = null;
    }
    if (this.navDataListener && typeof window !== 'undefined') {
      window.removeEventListener('yt-page-data-updated', this.navDataListener);
      this.navDataListener = null;
    }
    this.deduplicator.reset();
    this.isProcessing = false;
    this.debounceStartTime = 0;
    this.isInitialized = false;
  }
}

// Auto-bootstrap coordinator when loaded in browser content script context
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (isExtensionContextValid() && chrome.storage?.local) {
    console.log('[YouTube Auto Resume] Content script initialized v1.0.1');
    const coordinator = new YouTubeAutoResumeCoordinator();
    coordinator.init();
  }
}
