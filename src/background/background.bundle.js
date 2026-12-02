(() => {
  // src/common/constants.js
  var DNR_RULESETS = {
    AD_BLOCKING: "ad_blocking_rules"
  };
  var DEFAULT_SETTINGS = {
    enabled: false,
    autoResumeEnabled: true,
    adBlockingEnabled: true,
    cosmeticFilteringEnabled: true,
    networkFilteringEnabled: true,
    inStreamAdHandlingEnabled: false,
    youtubeEnabled: true,
    youtubeMusicEnabled: false,
    diagnosticsEnabled: false
  };
  var STORAGE_KEYS = {
    SETTINGS: "yt_auto_resume_settings",
    DIAGNOSTICS: "yt_auto_resume_diagnostics"
  };
  var DIAGNOSTIC_EVENTS = {
    // Lifecycle & Configuration
    CONTENT_SCRIPT_INITIALIZED: "content_script_initialized",
    SETTINGS_UPDATED: "settings_updated",
    NAVIGATION_RESET: "navigation_reset",
    WINDOW_OCCLUDED: "window_occluded",
    WINDOW_RESTORED: "window_restored",
    // DOM Observation & Container Health
    CONTAINER_BOOTSTRAP_WATCHING: "container_bootstrap_watching",
    CONTAINER_OBSERVED: "container_observed",
    CONTAINER_DISCONNECTED: "container_disconnected",
    CONTAINER_RECONNECTED: "container_reconnected",
    // Debouncing & Throttling
    DEBOUNCE_MAX_WAIT_TRIGGERED: "debounce_max_wait_triggered",
    // Detection & Gating (Inactivity)
    PROMPT_DETECTED: "prompt_detected",
    PROMPT_CANDIDATE_NOT_VISIBLE: "prompt_candidate_not_visible",
    PROMPT_ALREADY_HANDLED: "prompt_already_handled",
    AMBIGUOUS_PROMPT_IGNORED: "ambiguous_prompt_ignored",
    COOLDOWN_THROTTLED: "cooldown_throttled",
    EVALUATION_SKIPPED_DISABLED: "evaluation_skipped_disabled",
    // Button Resolution & Action (Inactivity)
    BUTTON_RESOLVED_SHADOW: "button_resolved_shadow",
    BUTTON_NOT_FOUND: "button_not_found",
    CONTINUE_CLICKED: "continue_clicked",
    CLICK_DISPATCH_FAILED: "click_dispatch_failed",
    // Playback Verification & Retries (Inactivity)
    PLAYBACK_VERIFIED: "playback_verified",
    PLAYBACK_VERIFY_FAILED: "playback_verify_failed",
    RETRY_ATTEMPTED: "retry_attempted",
    RETRY_EXHAUSTED: "retry_exhausted",
    ACTION_EXECUTION_ERROR: "action_execution_error",
    // Ad Blocking Lifecycle & Compatibility
    AD_DETECTED: "ad_detected",
    AD_ENDED: "ad_ended",
    AD_AMBIGUOUS_STATE_IGNORED: "ad_ambiguous_state_ignored",
    COSMETIC_FILTERING_TOGGLED: "cosmetic_filtering_toggled",
    AD_COMPATIBILITY_WARNING_DETECTED: "ad_compatibility_warning_detected",
    AD_CIRCUIT_BREAKER_TRIGGERED: "ad_circuit_breaker_triggered",
    AD_COMPATIBILITY_RECOVERED: "ad_compatibility_recovered",
    NETWORK_RULESET_SYNCED: "network_ruleset_synced",
    IN_STREAM_AD_HANDLED: "in_stream_ad_handled",
    IN_STREAM_AD_RESTORED: "in_stream_ad_restored",
    IN_STREAM_AD_ERROR: "in_stream_ad_error"
  };
  var LIMITS = {
    MAX_DIAGNOSTICS_ENTRIES: 50,
    COOLDOWN_MS: 3e3,
    DEBOUNCE_MS: 50,
    MAX_DEBOUNCE_WAIT_MS: 200,
    VERIFICATION_TIMEOUT_MS: 1500,
    MAX_RETRIES: 3,
    RETRY_DELAY_MS: 1e3,
    SHADOW_MAX_DEPTH: 4,
    COMPATIBILITY_MAX_TRIPS: 3,
    IN_STREAM_MIN_PLAYBACK_RATE: 0.0625,
    IN_STREAM_MAX_PLAYBACK_RATE: 16,
    IN_STREAM_TARGET_PLAYBACK_RATE: 16
  };

  // src/common/storage.js
  var settingsCache = null;
  var settingsWriteQueue = Promise.resolve();
  function getCachedSettings() {
    return settingsCache ? { ...settingsCache } : null;
  }
  function updateCachedSettings(settings) {
    settingsCache = settings ? { ...settings } : null;
  }
  function isExtensionContextValid() {
    if (typeof chrome === "undefined" || !chrome) {
      return false;
    }
    if ("runtime" in chrome && chrome.runtime) {
      return Boolean(chrome.runtime.id);
    }
    return Boolean(chrome.storage);
  }
  function normalizeSettings(raw) {
    const adBlocking = typeof raw.adBlockingEnabled === "boolean" ? raw.adBlockingEnabled : typeof raw.adControlEnabled === "boolean" ? raw.adControlEnabled : DEFAULT_SETTINGS.adBlockingEnabled;
    return {
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_SETTINGS.enabled,
      autoResumeEnabled: typeof raw.autoResumeEnabled === "boolean" ? raw.autoResumeEnabled : DEFAULT_SETTINGS.autoResumeEnabled,
      adBlockingEnabled: adBlocking,
      cosmeticFilteringEnabled: typeof raw.cosmeticFilteringEnabled === "boolean" ? raw.cosmeticFilteringEnabled : DEFAULT_SETTINGS.cosmeticFilteringEnabled,
      networkFilteringEnabled: typeof raw.networkFilteringEnabled === "boolean" ? raw.networkFilteringEnabled : DEFAULT_SETTINGS.networkFilteringEnabled,
      inStreamAdHandlingEnabled: typeof raw.inStreamAdHandlingEnabled === "boolean" ? raw.inStreamAdHandlingEnabled : DEFAULT_SETTINGS.inStreamAdHandlingEnabled,
      youtubeEnabled: typeof raw.youtubeEnabled === "boolean" ? raw.youtubeEnabled : DEFAULT_SETTINGS.youtubeEnabled,
      youtubeMusicEnabled: typeof raw.youtubeMusicEnabled === "boolean" ? raw.youtubeMusicEnabled : DEFAULT_SETTINGS.youtubeMusicEnabled,
      diagnosticsEnabled: typeof raw.diagnosticsEnabled === "boolean" ? raw.diagnosticsEnabled : DEFAULT_SETTINGS.diagnosticsEnabled
    };
  }
  async function getSettings() {
    try {
      if (!isExtensionContextValid() || !chrome.storage?.local) {
        return settingsCache ? { ...settingsCache } : { ...DEFAULT_SETTINGS };
      }
      const result = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
      const stored = result?.[STORAGE_KEYS.SETTINGS];
      if (!stored || typeof stored !== "object") {
        settingsCache = { ...DEFAULT_SETTINGS };
        return { ...DEFAULT_SETTINGS };
      }
      const resolved = normalizeSettings(stored);
      settingsCache = { ...resolved };
      return resolved;
    } catch (err) {
      const isInvalidated = err instanceof Error && err.message?.includes("Extension context invalidated");
      if (!isInvalidated) {
        console.warn("[YouTube Auto Resume] Error reading settings, falling back to defaults:", err);
      }
      return settingsCache ? { ...settingsCache } : { ...DEFAULT_SETTINGS };
    }
  }
  function onSettingsChanged(callback) {
    if (!isExtensionContextValid() || !chrome.storage?.onChanged) {
      return () => {
      };
    }
    const listener = (changes, areaName) => {
      if (areaName === "local" && changes[STORAGE_KEYS.SETTINGS]) {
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

  // src/common/logger.js
  var logQueue = Promise.resolve();
  async function logDiagnosticEvent(event, details = "") {
    if (!isExtensionContextValid()) {
      return Promise.resolve();
    }
    logQueue = logQueue.then(async () => {
      try {
        if (!isExtensionContextValid() || !chrome.storage?.local) {
          return;
        }
        const settings = getCachedSettings() || await getSettings();
        if (!settings?.diagnosticsEnabled) {
          return;
        }
        const result = await chrome.storage.local.get(STORAGE_KEYS.DIAGNOSTICS);
        const existingLogs = Array.isArray(result?.[STORAGE_KEYS.DIAGNOSTICS]) ? result[STORAGE_KEYS.DIAGNOSTICS] : [];
        const newEntry = {
          timestamp: (/* @__PURE__ */ new Date()).toISOString(),
          event,
          details: typeof details === "string" ? details : JSON.stringify(details)
        };
        const updatedLogs = [...existingLogs, newEntry].slice(-LIMITS.MAX_DIAGNOSTICS_ENTRIES);
        await chrome.storage.local.set({ [STORAGE_KEYS.DIAGNOSTICS]: updatedLogs });
      } catch (err) {
        const isInvalidated = err instanceof Error && err.message?.includes("Extension context invalidated");
        if (!isInvalidated) {
          console.warn("[YouTube Auto Resume] Diagnostics log failed:", err);
        }
      }
    });
    return logQueue;
  }

  // src/background/background.js
  var SESSION_COMPAT_ROLLBACK_KEY = "yt_auto_resume_compat_rollback";
  var inMemoryCompatRollback = false;
  function shouldEnableNetworkRuleset(settings) {
    return Boolean(
      settings && settings.enabled && settings.adBlockingEnabled && settings.networkFilteringEnabled && settings.youtubeEnabled
    );
  }
  async function getCompatibilityRollbackState() {
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.session) {
        const res = await chrome.storage.session.get(SESSION_COMPAT_ROLLBACK_KEY);
        if (typeof res?.[SESSION_COMPAT_ROLLBACK_KEY] === "boolean") {
          inMemoryCompatRollback = res[SESSION_COMPAT_ROLLBACK_KEY];
          return inMemoryCompatRollback;
        }
      }
    } catch {
    }
    return inMemoryCompatRollback;
  }
  async function setCompatibilityRollbackState(active) {
    inMemoryCompatRollback = Boolean(active);
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.session) {
        await chrome.storage.session.set({ [SESSION_COMPAT_ROLLBACK_KEY]: inMemoryCompatRollback });
      }
    } catch {
    }
  }
  async function syncNetworkRuleset() {
    if (!isExtensionContextValid() || typeof chrome === "undefined" || !chrome.declarativeNetRequest) {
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
          enableRulesetIds: [rulesetId]
        });
      } else {
        await chrome.declarativeNetRequest.updateEnabledRulesets({
          disableRulesetIds: [rulesetId]
        });
      }
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.NETWORK_RULESET_SYNCED, {
        rulesetId,
        enabled: desiredEnabled,
        compatRollback
      });
      return { enabled: desiredEnabled, updated: true };
    } catch (err) {
      console.error("[YouTube Auto Resume] Failed to sync DNR ruleset:", err);
      return { enabled: false, updated: false };
    }
  }
  function registerBackgroundListeners() {
    if (!isExtensionContextValid() || typeof chrome === "undefined") {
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
      if (!message || typeof message !== "object") {
        return false;
      }
      if (message.type === "COMPATIBILITY_CIRCUIT_STATE") {
        setCompatibilityRollbackState(Boolean(message.tripped)).then(() => syncNetworkRuleset()).then((res) => sendResponse?.(res)).catch(() => sendResponse?.({ enabled: false, updated: false }));
        return true;
      }
      return false;
    });
  }
  if (typeof self !== "undefined" && typeof ServiceWorkerGlobalScope !== "undefined" && self instanceof ServiceWorkerGlobalScope) {
    registerBackgroundListeners();
    syncNetworkRuleset();
  }
})();
