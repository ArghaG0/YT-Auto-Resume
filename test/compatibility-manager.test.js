import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { CompatibilityManager, detectCompatibilityIssue } from '../src/content/ad-blocker/compatibility-manager.js';
import {
  validateExceptionRuleText,
  setSiteAllowlisted,
  setFeatureExceptionForSite,
  addCustomExceptionRule,
  compileCustomNetworkExceptions,
  getExceptionsConfig,
} from '../src/content/ad-blocker/exception-manager.js';
import { YouTubeAutoResumeCoordinator } from '../src/content/content.js';
import { CSS_CLASSES, LIMITS } from '../src/common/constants.js';
import { getDiagnosticLogs, clearDiagnosticLogs, updateCachedSettings } from '../src/common/logger.js';

describe('compatibility-manager.js - Phase 3 Playback Safety & Circuit Breaker', () => {
  let mockStorage = {};

  beforeEach(() => {
    document.body.innerHTML = '';
    document.documentElement.className = '';
    updateCachedSettings({
      enabled: true,
      autoResumeEnabled: true,
      adBlockingEnabled: true,
      cosmeticFilteringEnabled: true,
      youtubeEnabled: true,
      diagnosticsEnabled: true,
    });

    mockStorage = {
      yt_auto_resume_settings: {
        enabled: true,
        autoResumeEnabled: true,
        adBlockingEnabled: true,
        cosmeticFilteringEnabled: true,
        youtubeEnabled: true,
        youtubeMusicEnabled: false,
        diagnosticsEnabled: true,
      },
      yt_auto_resume_diagnostics: [],
    };

    globalThis.chrome = {
      runtime: { id: 'mock-compat-id' },
      storage: {
        local: {
          get: vi.fn(async (keys) => (typeof keys === 'string' ? { [keys]: mockStorage[keys] } : { ...mockStorage })),
          set: vi.fn(async (items) => { Object.assign(mockStorage, items); }),
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      },
    };
  });

  afterEach(async () => {
    await clearDiagnosticLogs();
  });

  describe('detectCompatibilityIssue()', () => {
    it('ignores hidden placeholder error screens during normal playback', () => {
      const errorScreen = document.createElement('div');
      errorScreen.id = 'error-screen';
      errorScreen.style.display = 'none';
      document.body.appendChild(errorScreen);

      expect(detectCompatibilityIssue().detected).toBe(false);
    });

    it('detects visible anti-adblock enforcement banners', () => {
      const enforcement = document.createElement('ytd-enforcement-message-view-model');
      enforcement.style.display = 'block';
      document.body.appendChild(enforcement);

      const res = detectCompatibilityIssue();
      expect(res.detected).toBe(true);
      expect(res.type).toBe('enforcement_warning');
    });

    it('detects visible playability errors, player error screens, and fatal <video> MediaError', () => {
      const playability = document.createElement('yt-playability-error-supported-renderers');
      playability.style.display = 'block';
      document.body.appendChild(playability);

      const res = detectCompatibilityIssue();
      expect(res.detected).toBe(true);
      expect(res.type).toBe('playability_error');

      playability.remove();

      const player = document.createElement('div');
      player.id = 'movie_player';
      const video = document.createElement('video');
      Object.defineProperty(video, 'error', { value: { code: 4 } });
      player.appendChild(video);
      document.body.appendChild(player);

      const mediaErrRes = detectCompatibilityIssue();
      expect(mediaErrRes.detected).toBe(true);
      expect(mediaErrRes.type).toBe('playback_media_error');
      expect(mediaErrRes.mediaErrorCode).toBe(4);
    });
  });

  describe('CompatibilityManager Circuit Breaker & Recovery', () => {
    it('trips circuit breaker once, invokes rollback, and logs diagnostics', async () => {
      const onTrip = vi.fn();
      const manager = new CompatibilityManager({ onTrip });

      const enforcement = document.createElement('ytd-enforcement-message-view-model');
      enforcement.style.display = 'block';
      document.body.appendChild(enforcement);

      const first = await manager.evaluate();
      expect(first.tripped).toBe(true);
      expect(manager.isFilteringAllowed()).toBe(false);
      // Selective rollback: enforcement disables cosmetic first while preserving safe network tier
      expect(manager.isTierAllowed('cosmetic')).toBe(false);
      expect(manager.isTierAllowed('network')).toBe(true);
      expect(onTrip).toHaveBeenCalledTimes(1);

      // Re-evaluating while tripped must not trigger duplicate loops
      const second = await manager.evaluate();
      expect(second.tripped).toBe(true);
      expect(onTrip).toHaveBeenCalledTimes(1);

      // Persisting warning across SPA navigation escalates rollback to network tier cleanly
      await manager.handleNavigation();
      expect(manager.isTierAllowed('cosmetic')).toBe(false);
      expect(manager.isTierAllowed('network')).toBe(false);

      const logs = await getDiagnosticLogs();
      const eventNames = logs.map((l) => l.event);
      expect(eventNames).toContain('ad_compatibility_warning_detected');
      expect(eventNames).toContain('ad_circuit_breaker_triggered');
    });

    it('immediately rolls back both tiers on navigation or playability fault', async () => {
      const manager = new CompatibilityManager({ maxTrips: 3 });
      const navFault = await manager.reportNavigationFault('watch_player_missing');
      expect(navFault.tripped).toBe(true);
      expect(manager.isTierAllowed('cosmetic')).toBe(false);
      expect(manager.isTierAllowed('network')).toBe(false);
    });

    it('recovers across SPA navigation once warning clears until maxTrips causes sticky lock', async () => {
      const onTrip = vi.fn();
      const manager = new CompatibilityManager({ maxTrips: 2, onTrip });

      const errEl = document.createElement('div');
      errEl.id = 'error-screen';
      errEl.style.display = 'block';
      document.body.appendChild(errEl);

      // Trip #1
      await manager.evaluate();
      expect(manager.isFilteringAllowed()).toBe(false);
      expect(manager.stickyDisabled).toBe(false);

      // Clear error and navigate -> recovers
      errEl.style.display = 'none';
      const recovered = await manager.handleNavigation();
      expect(recovered).toBe(true);
      expect(manager.isFilteringAllowed()).toBe(true);

      // Trip #2 reaches maxTrips -> sticky lock
      errEl.style.display = 'block';
      await manager.evaluate();
      expect(manager.stickyDisabled).toBe(true);

      // Even if warning clears, stickyDisabled prevents infinite recovery loops
      errEl.style.display = 'none';
      const recoveredAfterMax = await manager.handleNavigation();
      expect(recoveredAfterMax).toBe(false);
      expect(manager.isFilteringAllowed()).toBe(false);
    });

    it('reacts to #error-screen visibility attribute changes via scoped observer', async () => {
      const onTrip = vi.fn();
      const manager = new CompatibilityManager({ onTrip });

      const errEl = document.createElement('div');
      errEl.id = 'error-screen';
      errEl.setAttribute('hidden', '');
      document.body.appendChild(errEl);

      manager.attachScopedErrorObserver();
      expect(manager.isFilteringAllowed()).toBe(true);

      // Error screen becomes visible
      errEl.removeAttribute('hidden');
      errEl.style.display = 'block';

      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(manager.isFilteringAllowed()).toBe(false);
      expect(onTrip).toHaveBeenCalledTimes(1);
      manager.destroy();
    });
  });

  describe('Coordinator Integration & Auto Resume Independence', () => {
    it('rolls back cosmetic filtering on enforcement warning while keeping Auto Resume active', async () => {
      const popupContainer = document.createElement('ytd-popup-container');
      document.body.appendChild(popupContainer);

      const enforcement = document.createElement('ytd-enforcement-message-view-model');
      enforcement.style.display = 'block';
      document.body.appendChild(enforcement);

      const coordinator = new YouTubeAutoResumeCoordinator();
      await coordinator.init();

      // Compatibility warning must disable cosmetic filtering immediately
      expect(coordinator.compatibilityManager.isFilteringAllowed()).toBe(false);
      expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(false);

      // Auto Resume MUST continue handling inactivity prompts cleanly
      let resumedClicked = false;
      const dialog = document.createElement('tp-yt-paper-dialog');
      dialog.setAttribute('role', 'dialog');
      dialog.style.display = 'block';
      dialog.innerHTML = `
        <yt-confirm-dialog-renderer>
          <h2>Video paused. Continue watching?</h2>
          <div id="confirm-button"><button>Yes</button></div>
        </yt-confirm-dialog-renderer>
      `;
      dialog.querySelector('button').addEventListener('click', () => { resumedClicked = true; });
      popupContainer.appendChild(dialog);

      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(resumedClicked).toBe(true);

      expect(LIMITS.COMPATIBILITY_MAX_TRIPS).toBe(3);
      coordinator.destroy();
    });

    it('supports per-feature/site allowlisting and custom @@ / #@# exceptions cleanly without disturbing Auto Resume', async () => {
      expect(validateExceptionRuleText('||blocked.example.com^').valid).toBe(false);
      expect(validateExceptionRuleText('youtube.com##+js(abort)').valid).toBe(false);
      expect(validateExceptionRuleText('@@||safe-partner.example.com^$domain=youtube.com').valid).toBe(true);
      expect(validateExceptionRuleText('youtube.com#@#ytd-promoted-video-renderer').valid).toBe(true);

      await addCustomExceptionRule('@@||safe-partner.example.com^$domain=youtube.com');
      await addCustomExceptionRule('#@#ytd-promoted-video-renderer');

      const config = await getExceptionsConfig();
      expect(compileCustomNetworkExceptions(config)).toHaveLength(1);

      const promo = document.createElement('ytd-promoted-video-renderer');
      document.body.appendChild(promo);

      const coordinator = new YouTubeAutoResumeCoordinator();
      try {
        await coordinator.init();

        // Custom #@# exception exempts matching element cleanly
        expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(true);
        expect(promo.getAttribute('data-ytar-excepted')).toBe('true');

        // Per-feature site exception disables cosmetic tier while leaving Auto Resume untouched
        await setFeatureExceptionForSite('localhost', 'cosmetic', true);
        await coordinator.syncAdBlockingState();
        expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(false);

        // Site allowlist suppresses all ad tiers cleanly
        await setSiteAllowlisted('www.youtube.com', true);
        const updatedConfig = await getExceptionsConfig();
        expect(updatedConfig.allowlistedSites).toContain('www.youtube.com');
      } finally {
        coordinator.destroy();
      }
    });
  });
});
