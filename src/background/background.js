/**
 * Minimal MV3 Service Worker for YouTube Auto Resume
 *
 * Strictly manages persistent synchronization of compiled static DNR rulesets
 * (`core_exclusions` + `network_ads`) across extension installs, browser restarts,
 * settings toggles, and Compatibility Manager circuit-breaker rollbacks.
 */

import { STORAGE_KEYS } from '../common/constants.js';
import { getSettings, onSettingsChanged, isExtensionContextValid } from '../common/storage.js';
import { updateCachedSettings } from '../common/logger.js';
import { shouldEnableNetworkRuleset, syncStaticRulesets, updateDynamicExceptionRules } from './dnr-manager.js';
import { getFilterListState, isBundledListEnabled, setFilterListEnabled } from './filter-list-manager.js';
import {
  getExceptionsConfig,
  isFeatureSuppressedByException,
  compileCustomNetworkExceptions,
} from '../content/ad-blocker/exception-manager.js';

export { shouldEnableNetworkRuleset };

const SESSION_COMPAT_ROLLBACK_KEY = 'yt_auto_resume_compat_rollback';

let inMemoryCompatRollback = false;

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
 * Synchronizes static DNR rulesets with current user settings and compatibility rollback state.
 * @returns {Promise<{ enabled: boolean, updated: boolean, coreExclusionsEnabled: boolean }>}
 */
export async function syncNetworkRuleset() {
  if (!isExtensionContextValid() || typeof chrome === 'undefined' || !chrome.declarativeNetRequest) {
    return { enabled: false, updated: false, coreExclusionsEnabled: false };
  }

  const settings = await getSettings();
  updateCachedSettings(settings);

  const [listState, exceptions, compatRollback] = await Promise.all([
    getFilterListState(),
    getExceptionsConfig(),
    getCompatibilityRollbackState(),
  ]);

  const networkAllowlisted = isFeatureSuppressedByException(exceptions, 'www.youtube.com', 'network');
  const effectiveSettings = settings
    ? {
      ...settings,
      networkFilteringEnabled: Boolean(
        settings.networkFilteringEnabled &&
        isBundledListEnabled(listState, 'youtube_network') &&
        !networkAllowlisted
      ),
    }
    : settings;

  if (typeof chrome.declarativeNetRequest.updateDynamicRules === 'function') {
    const customNetworkAllows = compileCustomNetworkExceptions(exceptions);
    await updateDynamicExceptionRules(customNetworkAllows);
  }

  return syncStaticRulesets({ settings: effectiveSettings, compatRollback });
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

  chrome.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_KEYS.FILTER_LIST_STATE] || changes[STORAGE_KEYS.EXCEPTIONS]) {
      syncNetworkRuleset();
    }
  });

  chrome.runtime?.onMessage?.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') {
      return false;
    }
    if (message.type === 'COMPATIBILITY_CIRCUIT_STATE') {
      const networkTripped = message.disabledTiers ? Boolean(message.disabledTiers.network) : Boolean(message.tripped);
      setCompatibilityRollbackState(networkTripped)
        .then(() => syncNetworkRuleset())
        .then((res) => sendResponse?.(res))
        .catch(() => sendResponse?.({ enabled: false, updated: false, coreExclusionsEnabled: false }));
      return true;
    }
    if (message.type === 'SET_FILTER_LIST_ENABLED') {
      setFilterListEnabled(message.listId, Boolean(message.enabled))
        .then(async (res) => {
          await syncNetworkRuleset();
          sendResponse?.(res);
        })
        .catch(() => sendResponse?.({ updated: false }));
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
