(() => {
  // src/common/constants.js
  var DEFAULT_SETTINGS = {
    enabled: false,
    autoResumeEnabled: true,
    adBlockingEnabled: true,
    cosmeticFilteringEnabled: true,
    networkFilteringEnabled: true,
    youtubeEnabled: true,
    youtubeMusicEnabled: false,
    diagnosticsEnabled: false
  };
  var STORAGE_KEYS = {
    SETTINGS: "yt_auto_resume_settings",
    DIAGNOSTICS: "yt_auto_resume_diagnostics",
    FILTER_LIST_STATE: "yt_auto_resume_filter_lists",
    EXCEPTIONS: "yt_auto_resume_exceptions"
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
    FILTER_LIST_UPDATED: "filter_list_updated",
    AD_EXCEPTION_UPDATED: "ad_exception_updated"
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
    COMPATIBILITY_MAX_TRIPS: 3
  };

  // src/common/storage.js
  var settingsCache = null;
  var settingsWriteQueue = Promise.resolve();
  function getCachedSettings() {
    return settingsCache ? { ...settingsCache } : null;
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
  function saveSettings(partialSettings) {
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
        const isInvalidated = err instanceof Error && err.message?.includes("Extension context invalidated");
        if (!isInvalidated) {
          console.error("[YouTube Auto Resume] Failed to save settings:", err);
        }
        return false;
      }
    });
    settingsWriteQueue = op.catch(() => {
    });
    return op;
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

  // src/core/filter-engine/parser.js
  var SUPPORTED_RESOURCE_TYPES = Object.freeze({
    script: "script",
    image: "image",
    stylesheet: "stylesheet",
    font: "font",
    media: "media",
    xmlhttprequest: "xmlhttprequest",
    xhr: "xmlhttprequest",
    sub_frame: "sub_frame",
    subdocument: "sub_frame",
    ping: "ping",
    beacon: "ping",
    other: "other"
  });

  // src/core/filter-engine/prioritizer.js
  var PRIORITY_TIERS = Object.freeze({
    GENERIC_BLOCK_MIN: 10,
    GENERIC_BLOCK_MAX: 29,
    SCOPED_BLOCK_MIN: 30,
    SCOPED_BLOCK_MAX: 49,
    BUNDLED_ALLOW_MIN: 70,
    BUNDLED_ALLOW_MAX: 89,
    MAX_NON_EXCLUSION_PRIORITY: 89,
    DYNAMIC_ALLOW_MIN: 100,
    DYNAMIC_ALLOW_MAX: 890,
    CORE_EXCLUSION_PRIORITY: 1e3
  });
  var CHROME_DNR_ACTION_PRECEDENCE = Object.freeze({
    allow: 6,
    allowAllRequests: 5,
    block: 4,
    upgradeScheme: 3,
    redirect: 2,
    modifyHeaders: 1
  });

  // src/core/filter-engine/validator.js
  var DNR_QUOTAS = Object.freeze({
    MAX_STATIC_RULESETS: 100,
    MAX_ENABLED_STATIC_RULESETS: 50,
    STATIC_RULES_MAX: 3e4,
    DYNAMIC_SAFE_RULES_MAX: 3e4,
    DYNAMIC_UNSAFE_RULES_MAX: 5e3,
    SESSION_RULES_MAX: 5e3,
    REGEX_RULES_MAX: 1e3,
    REGEX_MAX_BYTES: 2048
  });

  // src/content/ad-blocker/exception-manager.js
  function normalizeExceptionsConfig(raw) {
    const allowlistedSites = Array.isArray(raw?.allowlistedSites) ? Array.from(new Set(raw.allowlistedSites.map((s) => String(s).trim().toLowerCase()).filter(Boolean))) : [];
    const disabledFeaturesBySite = {};
    if (raw?.disabledFeaturesBySite && typeof raw.disabledFeaturesBySite === "object") {
      for (const [site, flags] of Object.entries(raw.disabledFeaturesBySite)) {
        const cleanSite = String(site).trim().toLowerCase();
        if (!cleanSite || !flags || typeof flags !== "object") continue;
        disabledFeaturesBySite[cleanSite] = {
          cosmetic: Boolean(flags.cosmetic),
          network: Boolean(flags.network)
        };
      }
    }
    const customExceptionRules = Array.isArray(raw?.customExceptionRules) ? Array.from(new Set(raw.customExceptionRules.map((r) => String(r).trim()).filter(Boolean))) : [];
    return {
      allowlistedSites,
      disabledFeaturesBySite,
      customExceptionRules
    };
  }
  function isFeatureSuppressedByException(config, hostname, feature) {
    if (!config || !hostname) return false;
    const host = String(hostname).trim().toLowerCase();
    const matchesSite = (entry) => host === entry || host.endsWith(`.${entry}`);
    if (config.allowlistedSites.some(matchesSite)) {
      return true;
    }
    for (const [site, flags] of Object.entries(config.disabledFeaturesBySite || {})) {
      if (matchesSite(site) && flags?.[feature]) {
        return true;
      }
    }
    return false;
  }
  async function getExceptionsConfig() {
    try {
      if (!isExtensionContextValid() || !chrome.storage?.local) {
        return normalizeExceptionsConfig(null);
      }
      const res = await chrome.storage.local.get(STORAGE_KEYS.EXCEPTIONS);
      return normalizeExceptionsConfig(res?.[STORAGE_KEYS.EXCEPTIONS] || null);
    } catch {
      return normalizeExceptionsConfig(null);
    }
  }
  async function saveExceptionsConfig(config) {
    try {
      if (!isExtensionContextValid() || !chrome.storage?.local) {
        return false;
      }
      const normalized = normalizeExceptionsConfig(config);
      await chrome.storage.local.set({ [STORAGE_KEYS.EXCEPTIONS]: normalized });
      return true;
    } catch {
      return false;
    }
  }
  async function setSiteAllowlisted(hostname, allowlisted) {
    const cleanHost = String(hostname || "").trim().toLowerCase();
    if (!cleanHost) return { updated: false, config: await getExceptionsConfig() };
    const current = await getExceptionsConfig();
    const nextSites = allowlisted ? Array.from(/* @__PURE__ */ new Set([...current.allowlistedSites, cleanHost])) : current.allowlistedSites.filter((s) => s !== cleanHost);
    const nextConfig = { ...current, allowlistedSites: nextSites };
    const updated = await saveExceptionsConfig(nextConfig);
    if (updated) {
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_EXCEPTION_UPDATED, {
        action: allowlisted ? "site_allowlisted" : "site_unallowlisted",
        hostname: cleanHost
      });
    }
    return { updated, config: normalizeExceptionsConfig(nextConfig) };
  }

  // src/popup/popup.js
  var SESSION_COMPAT_ROLLBACK_KEY = "yt_auto_resume_compat_rollback";
  function getPopupStatusDisplay(settings, {
    isYouTubeActive = false,
    hasBackgroundYouTubeTab = false,
    siteAllowlisted = false,
    compatRollback = false
  } = {}) {
    let banner = "";
    if (compatRollback) {
      banner = "Compatibility guard rolled back problematic rules to protect playback.";
    } else if (siteAllowlisted) {
      banner = "Ad Blocking paused on this site via exception allowlist (Auto Resume unaffected).";
    }
    if (!settings?.enabled) {
      return {
        active: false,
        label: "Extension Disabled",
        sublabel: "Toggle master switch below to enable",
        banner
      };
    }
    const activeEngines = [];
    if (settings.autoResumeEnabled) activeEngines.push("Auto Resume");
    if (settings.adBlockingEnabled && !siteAllowlisted) activeEngines.push("Ad Blocking");
    if (activeEngines.length === 0) {
      return {
        active: false,
        label: "Features Paused",
        sublabel: "Enable Auto Resume or Ad Blocking below",
        banner
      };
    }
    const engineSummary = `${activeEngines.join(" + ")} active`;
    if (isYouTubeActive) {
      return {
        active: true,
        label: "Active on YouTube",
        sublabel: engineSummary,
        banner
      };
    }
    if (hasBackgroundYouTubeTab) {
      return {
        active: true,
        label: "Active in Background",
        sublabel: `${engineSummary} (background tab)`,
        banner
      };
    }
    return {
      active: true,
      label: "Ready for YouTube",
      sublabel: engineSummary,
      banner
    };
  }
  async function initPopupPage() {
    const masterToggle = document.getElementById("master-toggle");
    const autoResumeToggle = document.getElementById("auto-resume-toggle");
    const adBlockingToggle = document.getElementById("ad-blocking-toggle");
    const siteAllowlistRow = document.getElementById("site-allowlist-row");
    const siteAllowlistToggle = document.getElementById("site-allowlist-toggle");
    const siteAllowlistDesc = document.getElementById("site-allowlist-desc");
    const statusDot = document.getElementById("status-dot");
    const statusLabel = document.getElementById("status-label");
    const statusSublabel = document.getElementById("status-sublabel");
    const compatBanner = document.getElementById("compat-status-banner");
    const openOptionsBtn = document.getElementById("open-options-btn");
    const versionText = document.getElementById("version-text");
    if (versionText && typeof chrome !== "undefined" && chrome.runtime?.getManifest) {
      const manifest = chrome.runtime.getManifest();
      if (manifest?.version) {
        versionText.textContent = `v${manifest.version}`;
      }
    }
    let currentSettings = await getSettings();
    let exceptionsConfig = await getExceptionsConfig();
    let compatRollback = false;
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.session) {
        const sessionRes = await chrome.storage.session.get(SESSION_COMPAT_ROLLBACK_KEY);
        compatRollback = Boolean(sessionRes?.[SESSION_COMPAT_ROLLBACK_KEY]);
      }
    } catch {
      compatRollback = false;
    }
    if (masterToggle) masterToggle.checked = currentSettings.enabled;
    if (autoResumeToggle) autoResumeToggle.checked = currentSettings.autoResumeEnabled;
    if (adBlockingToggle) adBlockingToggle.checked = currentSettings.adBlockingEnabled;
    let isYouTubeActive = false;
    let hasBackgroundYouTubeTab = false;
    let activeHostname = "";
    try {
      if (typeof chrome !== "undefined" && chrome.tabs?.query) {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (activeTab?.url) {
          const url = new URL(activeTab.url);
          activeHostname = url.hostname.toLowerCase();
          isYouTubeActive = activeHostname.includes("youtube.com");
        }
        const allYtTabs = await chrome.tabs.query({ url: "*://*.youtube.com/*" });
        if (allYtTabs && allYtTabs.length > 0) {
          hasBackgroundYouTubeTab = true;
        }
      }
    } catch {
      isYouTubeActive = false;
      hasBackgroundYouTubeTab = false;
      activeHostname = "";
    }
    const isAllowlistSupportedHost = isYouTubeActive && Boolean(activeHostname);
    if (siteAllowlistRow) {
      siteAllowlistRow.style.display = isAllowlistSupportedHost ? "flex" : "none";
    }
    if (siteAllowlistDesc && activeHostname) {
      siteAllowlistDesc.textContent = `Allowlist ${activeHostname}`;
    }
    if (siteAllowlistToggle && isAllowlistSupportedHost) {
      siteAllowlistToggle.checked = isFeatureSuppressedByException(exceptionsConfig, activeHostname, "cosmetic");
    }
    function renderStatus() {
      if (!statusDot || !statusLabel) return;
      const siteAllowlisted = isAllowlistSupportedHost ? isFeatureSuppressedByException(exceptionsConfig, activeHostname, "cosmetic") : false;
      const status = getPopupStatusDisplay(currentSettings, {
        isYouTubeActive,
        hasBackgroundYouTubeTab,
        siteAllowlisted,
        compatRollback
      });
      statusDot.className = status.active ? "status-dot active" : "status-dot inactive";
      statusLabel.textContent = status.label;
      if (statusSublabel) {
        statusSublabel.textContent = status.sublabel;
      }
      if (compatBanner) {
        compatBanner.style.display = status.banner ? "block" : "none";
        compatBanner.textContent = status.banner;
      }
    }
    renderStatus();
    masterToggle?.addEventListener("change", async (e) => {
      currentSettings = { ...currentSettings, enabled: e.target.checked };
      await saveSettings({ enabled: e.target.checked });
      renderStatus();
    });
    autoResumeToggle?.addEventListener("change", async (e) => {
      currentSettings = { ...currentSettings, autoResumeEnabled: e.target.checked };
      await saveSettings({ autoResumeEnabled: e.target.checked });
      renderStatus();
    });
    adBlockingToggle?.addEventListener("change", async (e) => {
      currentSettings = { ...currentSettings, adBlockingEnabled: e.target.checked };
      await saveSettings({ adBlockingEnabled: e.target.checked });
      renderStatus();
    });
    siteAllowlistToggle?.addEventListener("change", async (e) => {
      if (!activeHostname) return;
      const res = await setSiteAllowlisted(activeHostname, e.target.checked);
      exceptionsConfig = res.config;
      renderStatus();
    });
    openOptionsBtn?.addEventListener("click", () => {
      if (typeof chrome !== "undefined" && chrome.runtime?.openOptionsPage) {
        chrome.runtime.openOptionsPage();
      }
    });
  }
  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initPopupPage);
  }
})();
