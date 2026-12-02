/**
 * Minimal MV3 Service Worker for YouTube Auto Resume
 *
 * Strictly manages persistent synchronization of the scoped static
 * `declarativeNetRequest` ruleset (`ad_blocking_rules`) across extension
 * installs, browser restarts, settings toggles, and Compatibility Manager
 * circuit-breaker rollbacks.
 */

import { DNR_RULESETS, DIAGNOSTIC_EVENTS } from '../common/constants.js';
import { getSettings, onSettingsChanged, isExtensionContextValid } from '../common/storage.js';
import { logDiagnosticEvent, updateCachedSettings } from '../common/logger.js';

const SESSION_COMPAT_ROLLBACK_KEY = 'yt_auto_resume_compat_rollback';

let inMemoryCompatRollback = false;

/**
 * Determines whether the static DNR ad-blocking ruleset should be enabled
 * based purely on stored user preferences.
 * @param {Record<string, any> | null} settings
 * @returns {boolean}
 */
export function shouldEnableNetworkRuleset(settings) {
  return Boolean(
    settings &&
    settings.enabled &&
    settings.adBlockingEnabled &&
    settings.networkFilteringEnabled &&
    settings.youtubeEnabled
  );
}

/**
 * Reads compatibility circuit-breaker rollback state from session storage or memory.
 * @returns {Promise<boolean>}
 */
export async function getCompatibilityRollbackState() {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
      const res = await chrome.storage.session.get(SESSION_COMPAT_ROLLBACK_KEY);
      if (typeof res?.[SESSION_COMPAT_ROLLBACK_KEY] === 'boolean') {
        inMemoryCompatRollback = res[SESSION_COMPAT_ROLLBACK_KEY];
        return inMemoryCompatRollback;
      }
    }
  } catch {
    // Fall back to in-memory flag if session storage is unavailable
  }
  return inMemoryCompatRollback;
}

/**
 * Updates compatibility circuit-breaker rollback state for the current session.
 * @param {boolean} active
 * @returns {Promise<void>}
 */
export async function setCompatibilityRollbackState(active) {
  inMemoryCompatRollback = Boolean(active);
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
      await chrome.storage.session.set({ [SESSION_COMPAT_ROLLBACK_KEY]: inMemoryCompatRollback });
    }
  } catch {
    // Ignore storage session failure in unsupported test environments
  }
}

/**
 * Synchronizes `chrome.declarativeNetRequest` enabled rulesets with current user settings
 * and compatibility rollback state. Avoids redundant IPC updates when state already matches.
 * @returns {Promise<{ enabled: boolean, updated: boolean }>}
 */
export async function syncNetworkRuleset() {
  if (!isExtensionContextValid() || typeof chrome === 'undefined' || !chrome.declarativeNetRequest) {
    return { enabled: false, updated: false };
  }

  const settings = await getSettings();
  updateCachedSettings(settings);

  const compatRollback = await getCompatibilityRollbackState();
  const desiredEnabled = shouldEnableNetworkRuleset(settings) && !compatRollback;
  const rulesetId = DNR_RULESETS.AD_BLOCKING;

  try {
    const enabledRulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
    const currentlyEnabled = Array.isArray(enabledRulesets) && enabledRulesets.includes(rulesetId);

    if (desiredEnabled === currentlyEnabled) {
      return { enabled: currentlyEnabled, updated: false };
    }

    if (desiredEnabled) {
      await chrome.declarativeNetRequest.updateEnabledRulesets({
        enableRulesetIds: [rulesetId],
      });
    } else {
      await chrome.declarativeNetRequest.updateEnabledRulesets({
        disableRulesetIds: [rulesetId],
      });
    }

    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.NETWORK_RULESET_SYNCED, {
      rulesetId,
      enabled: desiredEnabled,
      compatRollback,
    });

    return { enabled: desiredEnabled, updated: true };
  } catch (err) {
    console.error('[YouTube Auto Resume] Failed to sync DNR ruleset:', err);
    return { enabled: false, updated: false };
  }
}

/**
 * Registers MV3 service worker listeners when running in extension service worker context.
 */
export function registerBackgroundListeners() {
  if (!isExtensionContextValid() || typeof chrome === 'undefined') {
    return;
  }

  chrome.runtime?.onInstalled?.addListener(() => {
    syncNetworkRuleset();
  });

  chrome.runtime?.onStartup?.addListener(() => {
    setCompatibilityRollbackState(false).then(() => syncNetworkRuleset());
  });

  onSettingsChanged(async (newSettings) => {
    if (!newSettings.enabled || !newSettings.adBlockingEnabled || !newSettings.networkFilteringEnabled) {
      await setCompatibilityRollbackState(false);
    }
    await syncNetworkRuleset();
  });

  chrome.runtime?.onMessage?.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') {
      return false;
    }
    if (message.type === 'COMPATIBILITY_CIRCUIT_STATE') {
      setCompatibilityRollbackState(Boolean(message.tripped))
        .then(() => syncNetworkRuleset())
        .then((res) => sendResponse?.(res))
        .catch(() => sendResponse?.({ enabled: false, updated: false }));
      return true;
    }
    return false;
  });
}

// Auto-register only when executing inside an MV3 Service Worker global scope
if (typeof self !== 'undefined' && typeof ServiceWorkerGlobalScope !== 'undefined' && self instanceof ServiceWorkerGlobalScope) {
  registerBackgroundListeners();
  syncNetworkRuleset();
}
