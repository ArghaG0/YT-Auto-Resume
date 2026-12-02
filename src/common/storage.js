/**
 * Storage Abstraction Layer for YouTube Auto Resume
 */

import { DEFAULT_SETTINGS, STORAGE_KEYS } from './constants.js';

// In-memory cache of settings to eliminate redundant storage IPC reads
let settingsCache = null;
// Serializes read-modify-write updates so rapid consecutive UI toggles never overwrite each other
let settingsWriteQueue = Promise.resolve();

/**
 * Returns the currently cached settings if available.
 * @returns {typeof DEFAULT_SETTINGS | null}
 */
export function getCachedSettings() {
  return settingsCache ? { ...settingsCache } : null;
}

/**
 * Manually updates the in-memory settings cache.
 * @param {Record<string, any>|null} settings
 */
export function updateCachedSettings(settings) {
  settingsCache = settings ? { ...settings } : null;
}

/**
 * Synchronously checks if the extension context is still active and valid.
 * In Chromium, chrome.runtime.id becomes undefined the instant the extension is reloaded or unloaded.
 * @returns {boolean}
 */
export function isExtensionContextValid() {
  if (typeof chrome === 'undefined' || !chrome) {
    return false;
  }
  if ('runtime' in chrome && chrome.runtime) {
    return Boolean(chrome.runtime.id);
  }
  return Boolean(chrome.storage);
}

/**
 * Resolves settings object safely with backward-compatible migration from v1.0.1.
 * Maps legacy `adControlEnabled` to `adBlockingEnabled` without touching `autoResumeEnabled`
 * and drops removed `autoClickSkip`.
 * @param {Record<string, any>} raw
 * @returns {typeof DEFAULT_SETTINGS}
 */
function normalizeSettings(raw) {
  const adBlocking = typeof raw.adBlockingEnabled === 'boolean'
    ? raw.adBlockingEnabled
    : typeof raw.adControlEnabled === 'boolean'
      ? raw.adControlEnabled
      : DEFAULT_SETTINGS.adBlockingEnabled;

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_SETTINGS.enabled,
    autoResumeEnabled: typeof raw.autoResumeEnabled === 'boolean' ? raw.autoResumeEnabled : DEFAULT_SETTINGS.autoResumeEnabled,
    adBlockingEnabled: adBlocking,
    cosmeticFilteringEnabled: typeof raw.cosmeticFilteringEnabled === 'boolean' ? raw.cosmeticFilteringEnabled : DEFAULT_SETTINGS.cosmeticFilteringEnabled,
    networkFilteringEnabled: typeof raw.networkFilteringEnabled === 'boolean' ? raw.networkFilteringEnabled : DEFAULT_SETTINGS.networkFilteringEnabled,
    inStreamAdHandlingEnabled: typeof raw.inStreamAdHandlingEnabled === 'boolean' ? raw.inStreamAdHandlingEnabled : DEFAULT_SETTINGS.inStreamAdHandlingEnabled,
    youtubeEnabled: typeof raw.youtubeEnabled === 'boolean' ? raw.youtubeEnabled : DEFAULT_SETTINGS.youtubeEnabled,
    youtubeMusicEnabled: typeof raw.youtubeMusicEnabled === 'boolean' ? raw.youtubeMusicEnabled : DEFAULT_SETTINGS.youtubeMusicEnabled,
    diagnosticsEnabled: typeof raw.diagnosticsEnabled === 'boolean' ? raw.diagnosticsEnabled : DEFAULT_SETTINGS.diagnosticsEnabled,
  };
}

/**
 * Retrieves the current settings with fallback to cached settings or defaults.
 * Does not invoke storage or throw when extension context is invalidated.
 * @returns {Promise<typeof DEFAULT_SETTINGS>}
 */
export async function getSettings() {
  try {
    if (!isExtensionContextValid() || !chrome.storage?.local) {
      return settingsCache ? { ...settingsCache } : { ...DEFAULT_SETTINGS };
    }

    const result = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    const stored = result?.[STORAGE_KEYS.SETTINGS];

    if (!stored || typeof stored !== 'object') {
      settingsCache = { ...DEFAULT_SETTINGS };
      return { ...DEFAULT_SETTINGS };
    }

    const resolved = normalizeSettings(stored);
    settingsCache = { ...resolved };
    return resolved;
  } catch (err) {
    const isInvalidated = err instanceof Error && err.message?.includes('Extension context invalidated');
    if (!isInvalidated) {
      console.warn('[YouTube Auto Resume] Error reading settings, falling back to defaults:', err);
    }
    return settingsCache ? { ...settingsCache } : { ...DEFAULT_SETTINGS };
  }
}

/**
 * Updates settings with partial values.
 * Does not invoke storage or throw when extension context is invalidated.
 * @param {Partial<typeof DEFAULT_SETTINGS>} partialSettings
 * @returns {Promise<boolean>}
 */
export function saveSettings(partialSettings) {
  const op = settingsWriteQueue.then(async () => {
    try {
      if (!isExtensionContextValid() || !chrome.storage?.local) {
        return false;
      }

      const current = await getSettings();
      const updated = normalizeSettings({ ...current, ...partialSettings });
      await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: updated });
      settingsCache = { ...updated };
      return true;
    } catch (err) {
      const isInvalidated = err instanceof Error && err.message?.includes('Extension context invalidated');
      if (!isInvalidated) {
        console.error('[YouTube Auto Resume] Failed to save settings:', err);
      }
      return false;
    }
  });
  settingsWriteQueue = op.catch(() => {});
  return op;
}

/**
 * Registers a listener for settings changes.
 * @param {(newSettings: typeof DEFAULT_SETTINGS) => void} callback
 * @returns {() => void} Unsubscribe function
 */
export function onSettingsChanged(callback) {
  if (!isExtensionContextValid() || !chrome.storage?.onChanged) {
    return () => {};
  }

  const listener = (changes, areaName) => {
    if (areaName === 'local' && changes[STORAGE_KEYS.SETTINGS]) {
      const newValue = changes[STORAGE_KEYS.SETTINGS].newValue || DEFAULT_SETTINGS;
      const updated = normalizeSettings(newValue);
      settingsCache = { ...updated };
      callback(updated);
    }
  };

  chrome.storage.onChanged.addListener(listener);
  return () => {
    if (isExtensionContextValid() && chrome.storage?.onChanged) {
      chrome.storage.onChanged.removeListener(listener);
    }
  };
}

/**
 * Evaluates whether a specific feature is effectively active given current settings and domain.
 * @param {typeof DEFAULT_SETTINGS} settings
 * @param {'autoResume'|'adBlocking'|'cosmeticFiltering'|'networkFiltering'|'inStreamAdHandling'} feature
 * @param {string} [domain]
 * @returns {boolean}
 */
export function isFeatureEffective(settings, feature, domain = typeof window !== 'undefined' ? window.location?.hostname || '' : '') {
  if (!settings || !settings.enabled) {
    return false;
  }

  const isTestOrLocal = !domain || domain === 'localhost' || domain === '127.0.0.1';
  const isYouTube = isTestOrLocal || (domain.includes('youtube.com') && !domain.includes('music.youtube.com'));
  const isYouTubeMusic = domain.includes('music.youtube.com');

  const domainAllowed = (isYouTube && settings.youtubeEnabled) || (isYouTubeMusic && settings.youtubeMusicEnabled);
  if (!domainAllowed) {
    return false;
  }

  if (feature === 'autoResume') {
    return Boolean(settings.autoResumeEnabled);
  }
  if (feature === 'adBlocking') {
    return Boolean(settings.adBlockingEnabled);
  }
  if (feature === 'cosmeticFiltering') {
    return Boolean(settings.adBlockingEnabled && settings.cosmeticFilteringEnabled);
  }
  if (feature === 'networkFiltering') {
    return Boolean(settings.adBlockingEnabled && settings.networkFilteringEnabled);
  }
  if (feature === 'inStreamAdHandling') {
    return Boolean(settings.adBlockingEnabled && settings.inStreamAdHandlingEnabled);
  }
  return false;
}
