(() => {
  // src/common/constants.js
  var CSS_CLASSES = {
    COSMETIC_ACTIVE: "yt-auto-resume-cosmetic-active",
    COSMETIC_TIER_PROMOTED: "yt-auto-resume-tier-promoted"
  };
  var DNR_RULESETS = {
    CORE_EXCLUSIONS: "core_exclusions",
    NETWORK_ADS: "network_ads"
  };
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
  function isFeatureEffective(settings, feature, domain = typeof window !== "undefined" ? window.location?.hostname || "" : "") {
    if (!settings || !settings.enabled) {
      return false;
    }
    const isTestOrLocal = !domain || domain === "localhost" || domain === "127.0.0.1";
    const isYouTube = isTestOrLocal || domain.includes("youtube.com") && !domain.includes("music.youtube.com");
    const isYouTubeMusic = domain.includes("music.youtube.com");
    const domainAllowed = isYouTube && settings.youtubeEnabled || isYouTubeMusic && settings.youtubeMusicEnabled;
    if (!domainAllowed) {
      return false;
    }
    if (feature === "autoResume") {
      return Boolean(settings.autoResumeEnabled);
    }
    if (feature === "adBlocking") {
      return Boolean(settings.adBlockingEnabled);
    }
    if (feature === "cosmeticFiltering") {
      return Boolean(settings.adBlockingEnabled && settings.cosmeticFilteringEnabled);
    }
    if (feature === "networkFiltering") {
      return Boolean(settings.adBlockingEnabled && settings.networkFilteringEnabled);
    }
    return false;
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
  function computeSpecificityOffset(rule) {
    let score = 0;
    if (Array.isArray(rule.initiatorDomains) && rule.initiatorDomains.length > 0) {
      score += Math.min(8, rule.initiatorDomains.length * 2);
    }
    if (Array.isArray(rule.resourceTypes) && rule.resourceTypes.length > 0) {
      score += 4;
    }
    if (rule.domainType) {
      score += 3;
    }
    const url = String(rule.urlFilter || "");
    if (url.includes("/") && url.indexOf("/") > 2) {
      score += 4;
    }
    return Math.min(19, score);
  }
  function assignRulePriority(rule, { source = "bundled" } = {}) {
    if (source === "core" || rule?.isCoreExclusion) {
      return PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY;
    }
    const action = rule?.action?.type || rule?.action || "block";
    const offset = computeSpecificityOffset(rule);
    if (action === "allow" || action === "allowAllRequests") {
      if (source === "custom") {
        return Math.min(PRIORITY_TIERS.DYNAMIC_ALLOW_MAX, PRIORITY_TIERS.DYNAMIC_ALLOW_MIN + offset * 10);
      }
      return Math.min(PRIORITY_TIERS.BUNDLED_ALLOW_MAX, PRIORITY_TIERS.BUNDLED_ALLOW_MIN + offset);
    }
    const hasInitiators = Array.isArray(rule?.initiatorDomains) && rule.initiatorDomains.length > 0;
    const hasPath = String(rule?.urlFilter || "").replace(/^(\|\|[^/]+)/, "").includes("/");
    if (hasInitiators || hasPath) {
      return Math.min(PRIORITY_TIERS.SCOPED_BLOCK_MAX, PRIORITY_TIERS.SCOPED_BLOCK_MIN + offset);
    }
    return Math.min(PRIORITY_TIERS.GENERIC_BLOCK_MAX, PRIORITY_TIERS.GENERIC_BLOCK_MIN + offset);
  }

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
  var SAFE_DYNAMIC_ACTIONS = /* @__PURE__ */ new Set(["block", "allow", "allowAllRequests", "upgradeScheme"]);
  var VALID_DNR_ACTIONS = /* @__PURE__ */ new Set(["block", "allow", "allowAllRequests", "upgradeScheme", "redirect", "modifyHeaders"]);
  var PROTECTED_SUBSTRINGS = [
    "googlevideo",
    "videoplayback",
    "/youtubei/v1/player",
    "/youtubei/v1/next",
    "/youtubei/v1/browse",
    "/youtubei/v1/search",
    "youtubei/",
    "accounts.google.com"
  ];
  var SAFE_YOUTUBE_SUBPATHS = ["/pagead/", "/api/stats/ads", "/ptracking"];
  var FORBIDDEN_COSMETIC_TARGETS = [
    "ytd-popup-container",
    "tp-yt-paper-dialog",
    "yt-confirm-dialog-renderer",
    "#confirm-button",
    "#cancel-button",
    ".ytp-chrome-top",
    ".ytp-chrome-bottom",
    ".ytp-ad-player-overlay",
    ".html5-video-player",
    "#movie_player",
    "#comments",
    "ytd-comments"
  ];
  function getUtf8ByteLength(str) {
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code < 128) {
        bytes += 1;
      } else if (code < 2048) {
        bytes += 2;
      } else if (code >= 55296 && code <= 56319) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    }
    return bytes;
  }
  function findProtectedEndpointConflict(condition) {
    if (!condition || typeof condition !== "object") {
      return "missing_condition";
    }
    const requestDomains = Array.isArray(condition.requestDomains) ? condition.requestDomains.map((d) => String(d).toLowerCase()) : [];
    for (const domain of requestDomains) {
      if (domain.includes("googlevideo.com") || domain === "accounts.google.com") {
        return `protected_request_domain:${domain}`;
      }
      if ((domain === "youtube.com" || domain.endsWith(".youtube.com")) && !condition.urlFilter && !condition.regexFilter) {
        return `broad_youtube_request_domain:${domain}`;
      }
    }
    const urlFilter = String(condition.urlFilter || "").toLowerCase();
    const regexFilter = String(condition.regexFilter || "").toLowerCase();
    const combined = `${urlFilter} ${regexFilter}`;
    for (const token of PROTECTED_SUBSTRINGS) {
      if (combined.includes(token)) {
        return `protected_endpoint_pattern:${token}`;
      }
    }
    if (urlFilter.includes("youtube.com")) {
      const hasApprovedAdSubpath = SAFE_YOUTUBE_SUBPATHS.some((sub) => urlFilter.includes(sub));
      if (!hasApprovedAdSubpath) {
        return "broad_youtube_url_filter_without_safe_subpath";
      }
    }
    return null;
  }
  function validateDnrRule(rule, { allowCoreExclusion = false } = {}) {
    if (!rule || typeof rule !== "object") {
      return { valid: false, reason: "invalid_rule_object" };
    }
    if (!Number.isInteger(rule.id) || rule.id < 1) {
      return { valid: false, reason: "invalid_rule_id" };
    }
    const actionType = rule.action?.type;
    if (!actionType || !VALID_DNR_ACTIONS.has(actionType)) {
      return { valid: false, reason: `invalid_action_type:${actionType || "none"}` };
    }
    const priority = rule.priority ?? 1;
    if (!Number.isInteger(priority) || priority < 1) {
      return { valid: false, reason: "invalid_priority_integer" };
    }
    if (!allowCoreExclusion) {
      if (priority >= PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY) {
        return { valid: false, reason: "reserved_core_exclusion_priority" };
      }
      if (actionType !== "allow" && actionType !== "allowAllRequests" && priority > PRIORITY_TIERS.MAX_NON_EXCLUSION_PRIORITY) {
        return { valid: false, reason: "priority_exceeds_non_exclusion_cap" };
      }
    }
    const condition = rule.condition;
    if (!condition || typeof condition !== "object") {
      return { valid: false, reason: "missing_condition" };
    }
    if (!condition.urlFilter && !condition.regexFilter && (!Array.isArray(condition.requestDomains) || condition.requestDomains.length === 0)) {
      return { valid: false, reason: "unbounded_condition_without_url_or_domain" };
    }
    if (condition.urlFilter && condition.regexFilter) {
      return { valid: false, reason: "mutually_exclusive_urlFilter_and_regexFilter" };
    }
    if (!allowCoreExclusion && actionType !== "allow" && actionType !== "allowAllRequests") {
      const conflict = findProtectedEndpointConflict(condition);
      if (conflict) {
        return { valid: false, reason: conflict };
      }
    }
    if (typeof condition.regexFilter === "string") {
      if (getUtf8ByteLength(condition.regexFilter) >= DNR_QUOTAS.REGEX_MAX_BYTES) {
        return { valid: false, reason: "regex_exceeds_2kb_limit" };
      }
      if (/\(\?[=!<]|\\[1-9]/.test(condition.regexFilter)) {
        return { valid: false, reason: "unsupported_re2_lookaround_or_backreference" };
      }
      try {
        new RegExp(condition.regexFilter);
      } catch {
        return { valid: false, reason: "invalid_regex_syntax" };
      }
    }
    return { valid: true };
  }
  function validateDnrRuleset(rules, { pool = "static", allowCoreExclusions = false } = {}) {
    const validRules = [];
    const rejected = [];
    const quotaErrors = [];
    const seenIds = /* @__PURE__ */ new Set();
    if (!Array.isArray(rules)) {
      return { valid: false, validRules: [], rejected: [], quotaErrors: ["rules_not_an_array"] };
    }
    let regexCount = 0;
    let unsafeDynamicCount = 0;
    for (const rule of rules) {
      if (seenIds.has(rule?.id)) {
        rejected.push({ rule, reason: `duplicate_rule_id:${rule.id}` });
        continue;
      }
      const isCoreTagged = Boolean(allowCoreExclusions && rule?.priority === PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY && rule?.action?.type === "allow");
      const result = validateDnrRule(rule, { allowCoreExclusion: isCoreTagged });
      if (!result.valid) {
        rejected.push({ rule, reason: result.reason });
        continue;
      }
      seenIds.add(rule.id);
      if (rule.condition?.regexFilter) {
        regexCount += 1;
      }
      if (pool === "dynamic" && !SAFE_DYNAMIC_ACTIONS.has(rule.action.type)) {
        unsafeDynamicCount += 1;
      }
      validRules.push(rule);
    }
    if (pool === "static" && validRules.length > DNR_QUOTAS.STATIC_RULES_MAX) {
      quotaErrors.push(`static_quota_exceeded:${validRules.length}/${DNR_QUOTAS.STATIC_RULES_MAX}`);
    }
    if (pool === "dynamic") {
      if (validRules.length > DNR_QUOTAS.DYNAMIC_SAFE_RULES_MAX) {
        quotaErrors.push(`dynamic_safe_quota_exceeded:${validRules.length}/${DNR_QUOTAS.DYNAMIC_SAFE_RULES_MAX}`);
      }
      if (unsafeDynamicCount > DNR_QUOTAS.DYNAMIC_UNSAFE_RULES_MAX) {
        quotaErrors.push(`dynamic_unsafe_quota_exceeded:${unsafeDynamicCount}/${DNR_QUOTAS.DYNAMIC_UNSAFE_RULES_MAX}`);
      }
    }
    if (pool === "session" && validRules.length > DNR_QUOTAS.SESSION_RULES_MAX) {
      quotaErrors.push(`session_quota_exceeded:${validRules.length}/${DNR_QUOTAS.SESSION_RULES_MAX}`);
    }
    if (regexCount > DNR_QUOTAS.REGEX_RULES_MAX) {
      quotaErrors.push(`regex_quota_exceeded:${regexCount}/${DNR_QUOTAS.REGEX_RULES_MAX}`);
    }
    return {
      valid: rejected.length === 0 && quotaErrors.length === 0,
      validRules,
      rejected,
      quotaErrors
    };
  }
  function validateCosmeticSelector(selector) {
    if (typeof selector !== "string" || !selector.trim()) {
      return { valid: false, reason: "empty_selector" };
    }
    const trimmed = selector.trim();
    if (/[{};<>]|javascript:/i.test(trimmed)) {
      return { valid: false, reason: "unsafe_css_characters" };
    }
    const lower = trimmed.toLowerCase();
    if (lower === "*" || lower === "html" || lower === "body" || lower === "div" || lower === "span") {
      return { valid: false, reason: "overly_broad_selector" };
    }
    for (const protectedTarget of FORBIDDEN_COSMETIC_TARGETS) {
      if (lower.includes(protectedTarget)) {
        return { valid: false, reason: `protected_ui_target:${protectedTarget}` };
      }
    }
    if (/(?:^|[\s>+~,])video(?:$|[\s.#[:>+~,])/i.test(lower)) {
      return { valid: false, reason: "protected_ui_target:video" };
    }
    if (typeof document !== "undefined" && typeof document.createDocumentFragment === "function") {
      try {
        const frag = document.createDocumentFragment();
        frag.querySelector(trimmed);
      } catch {
        return { valid: false, reason: "invalid_css_selector_syntax" };
      }
    }
    return { valid: true };
  }

  // src/background/dnr-manager.js
  function shouldEnableNetworkRuleset(settings) {
    return Boolean(
      settings && settings.enabled && settings.adBlockingEnabled && settings.networkFilteringEnabled && settings.youtubeEnabled
    );
  }
  async function syncStaticRulesets({ settings, compatRollback = false } = {}) {
    if (typeof chrome === "undefined" || !chrome.declarativeNetRequest?.getEnabledRulesets) {
      return { enabled: false, updated: false, coreExclusionsEnabled: false };
    }
    const desiredNetworkEnabled = shouldEnableNetworkRuleset(settings) && !compatRollback;
    try {
      const enabledRulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
      const activeSet = new Set(Array.isArray(enabledRulesets) ? enabledRulesets : []);
      const hasCore = activeSet.has(DNR_RULESETS.CORE_EXCLUSIONS);
      const hasNetwork = activeSet.has(DNR_RULESETS.NETWORK_ADS);
      const enableRulesetIds = [];
      const disableRulesetIds = [];
      if (!hasCore) {
        enableRulesetIds.push(DNR_RULESETS.CORE_EXCLUSIONS);
      }
      if (desiredNetworkEnabled && !hasNetwork) {
        enableRulesetIds.push(DNR_RULESETS.NETWORK_ADS);
      } else if (!desiredNetworkEnabled && hasNetwork) {
        disableRulesetIds.push(DNR_RULESETS.NETWORK_ADS);
      }
      if (enableRulesetIds.length === 0 && disableRulesetIds.length === 0) {
        return {
          enabled: hasNetwork,
          updated: false,
          coreExclusionsEnabled: hasCore
        };
      }
      const updatePayload = {};
      if (enableRulesetIds.length > 0) updatePayload.enableRulesetIds = enableRulesetIds;
      if (disableRulesetIds.length > 0) updatePayload.disableRulesetIds = disableRulesetIds;
      await chrome.declarativeNetRequest.updateEnabledRulesets(updatePayload);
      if (desiredNetworkEnabled !== hasNetwork) {
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.NETWORK_RULESET_SYNCED, {
          rulesetId: DNR_RULESETS.NETWORK_ADS,
          enabled: desiredNetworkEnabled,
          compatRollback: Boolean(compatRollback)
        });
      }
      return {
        enabled: desiredNetworkEnabled,
        updated: true,
        coreExclusionsEnabled: true
      };
    } catch (err) {
      console.error("[YouTube Auto Resume] Failed to sync DNR static rulesets:", err);
      return { enabled: false, updated: false, coreExclusionsEnabled: false };
    }
  }
  async function updateDynamicExceptionRules(candidateRules = []) {
    if (typeof chrome === "undefined" || !chrome.declarativeNetRequest?.getDynamicRules || !chrome.declarativeNetRequest?.updateDynamicRules) {
      return { applied: false, ruleCount: 0, rejected: [], quotaErrors: ["dnr_dynamic_api_unavailable"] };
    }
    const exceptionOnly = [];
    const rejected = [];
    for (const rule of Array.isArray(candidateRules) ? candidateRules : []) {
      const actionType = rule?.action?.type;
      if (actionType !== "allow" && actionType !== "allowAllRequests") {
        rejected.push({ rule, reason: "only_allow_exceptions_permitted_in_dynamic_pool" });
        continue;
      }
      if ((rule.priority ?? 1) >= PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY) {
        rejected.push({ rule, reason: "reserved_core_exclusion_priority" });
        continue;
      }
      exceptionOnly.push(rule);
    }
    const validation = validateDnrRuleset(exceptionOnly, { pool: "dynamic", allowCoreExclusions: false });
    const allRejected = [...rejected, ...validation.rejected];
    if (validation.quotaErrors.length > 0) {
      return {
        applied: false,
        ruleCount: 0,
        rejected: allRejected,
        quotaErrors: validation.quotaErrors
      };
    }
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeRuleIds = (Array.isArray(existing) ? existing : []).map((r) => r.id);
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds,
      addRules: validation.validRules
    });
    return {
      applied: true,
      ruleCount: validation.validRules.length,
      rejected: allRejected,
      quotaErrors: []
    };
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
  var UNSUPPORTED_COSMETIC_MARKERS = [
    "##+js(",
    "#@#+js(",
    "#$#",
    "#@$#",
    "#?#",
    "#@?#"
  ];
  var UNSUPPORTED_PROCEDURAL_PSEUDOS = [
    ":has-text(",
    ":upward(",
    ":matches-css(",
    ":style(",
    ":remove(",
    ":xpath(",
    ":-abp-",
    ":watch-attr("
  ];
  function parseDomainList(rawDomains, delimiter) {
    const domains = [];
    const excludedDomains = [];
    if (!rawDomains) {
      return { domains, excludedDomains, valid: true };
    }
    const tokens = rawDomains.split(delimiter).map((t) => t.trim().toLowerCase()).filter(Boolean);
    for (const token of tokens) {
      const isNegated = token.startsWith("~");
      const clean = isNegated ? token.slice(1) : token;
      if (!clean || /[\s/\\*?[\]{}]/.test(clean)) {
        return { domains: [], excludedDomains: [], valid: false };
      }
      if (isNegated) {
        excludedDomains.push(clean);
      } else {
        domains.push(clean);
      }
    }
    return { domains, excludedDomains, valid: true };
  }
  function parseFilterLine(rawLine) {
    const raw = typeof rawLine === "string" ? rawLine.trim() : "";
    if (!raw || raw.startsWith("!") || raw.startsWith("[Adblock")) {
      return { kind: "comment", raw };
    }
    for (const marker of UNSUPPORTED_COSMETIC_MARKERS) {
      if (raw.includes(marker)) {
        return {
          kind: "unsupported",
          reason: `unsupported_procedural_syntax:${marker}`,
          raw
        };
      }
    }
    const isCosmeticException = raw.includes("#@#");
    const cosmeticSeparator = isCosmeticException ? "#@#" : raw.includes("##") ? "##" : null;
    if (cosmeticSeparator) {
      const sepIndex = raw.indexOf(cosmeticSeparator);
      const rawDomainPrefix = raw.slice(0, sepIndex).trim();
      const selector = raw.slice(sepIndex + cosmeticSeparator.length).trim();
      if (!selector) {
        return { kind: "unsupported", reason: "empty_cosmetic_selector", raw };
      }
      const lowerSelector = selector.toLowerCase();
      for (const pseudo of UNSUPPORTED_PROCEDURAL_PSEUDOS) {
        if (lowerSelector.includes(pseudo)) {
          return {
            kind: "unsupported",
            reason: `unsupported_procedural_pseudo:${pseudo}`,
            raw
          };
        }
      }
      const domainInfo = parseDomainList(rawDomainPrefix, ",");
      if (!domainInfo.valid) {
        return { kind: "unsupported", reason: "invalid_cosmetic_domain_scope", raw };
      }
      return {
        kind: "cosmetic",
        isException: isCosmeticException,
        domains: domainInfo.domains,
        excludedDomains: domainInfo.excludedDomains,
        selector,
        raw
      };
    }
    const isAllow = raw.startsWith("@@");
    const body = isAllow ? raw.slice(2).trim() : raw;
    const dollarIndex = body.lastIndexOf("$");
    const rawPattern = (dollarIndex >= 0 ? body.slice(0, dollarIndex) : body).trim();
    const rawModifiers = dollarIndex >= 0 ? body.slice(dollarIndex + 1).trim() : "";
    if (!rawPattern) {
      return { kind: "unsupported", reason: "empty_network_pattern", raw };
    }
    if (rawPattern.startsWith("/") && rawPattern.endsWith("/") && rawPattern.length >= 2) {
      return { kind: "unsupported", reason: "unsupported_regex_literal", raw };
    }
    const nonWildcardChars = rawPattern.replace(/[*|^]/g, "");
    if (nonWildcardChars.length < 3) {
      return { kind: "unsupported", reason: "pattern_too_broad", raw };
    }
    let initiatorDomains = [];
    let excludedInitiatorDomains = [];
    let domainType = null;
    let isBadfilter = false;
    const resourceTypes = [];
    if (rawModifiers) {
      const parts = rawModifiers.split(",").map((p) => p.trim()).filter(Boolean);
      for (const part of parts) {
        const lower = part.toLowerCase();
        if (lower.startsWith("domain=")) {
          const domainSpec = part.slice("domain=".length).trim();
          const parsedDomains = parseDomainList(domainSpec, "|");
          if (!parsedDomains.valid) {
            return { kind: "unsupported", reason: "invalid_domain_modifier", raw };
          }
          initiatorDomains = parsedDomains.domains;
          excludedInitiatorDomains = parsedDomains.excludedDomains;
          continue;
        }
        if (lower === "third-party" || lower === "3p") {
          if (domainType === "firstParty") {
            return { kind: "unsupported", reason: "conflicting_domain_type", raw };
          }
          domainType = "thirdParty";
          continue;
        }
        if (lower === "~third-party" || lower === "first-party" || lower === "1p") {
          if (domainType === "thirdParty") {
            return { kind: "unsupported", reason: "conflicting_domain_type", raw };
          }
          domainType = "firstParty";
          continue;
        }
        if (lower === "badfilter") {
          isBadfilter = true;
          continue;
        }
        if (SUPPORTED_RESOURCE_TYPES[lower]) {
          const mapped = SUPPORTED_RESOURCE_TYPES[lower];
          if (!resourceTypes.includes(mapped)) {
            resourceTypes.push(mapped);
          }
          continue;
        }
        return { kind: "unsupported", reason: `unsupported_modifier:${lower}`, raw };
      }
    }
    return {
      kind: "network",
      action: isAllow ? "allow" : "block",
      urlFilter: rawPattern,
      initiatorDomains,
      excludedInitiatorDomains,
      domainType,
      resourceTypes,
      isBadfilter,
      raw
    };
  }
  function parseFilterList(listText) {
    const networkRules = [];
    const cosmeticRules = [];
    const comments = [];
    const unsupported = [];
    if (typeof listText !== "string" || !listText) {
      return { networkRules, cosmeticRules, comments, unsupported };
    }
    const lines = listText.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const parsed = parseFilterLine(lines[i]);
      const entry = { ...parsed, lineNumber: i + 1 };
      if (entry.kind === "comment") {
        comments.push(entry);
      } else if (entry.kind === "network") {
        networkRules.push(entry);
      } else if (entry.kind === "cosmetic") {
        cosmeticRules.push(entry);
      } else {
        unsupported.push(entry);
      }
    }
    return { networkRules, cosmeticRules, comments, unsupported };
  }

  // src/core/filter-engine/deduplicator.js
  function normalizeSortedList(list) {
    if (!Array.isArray(list) || list.length === 0) return [];
    return Array.from(new Set(list.map((d) => String(d).trim().toLowerCase()).filter(Boolean))).sort();
  }
  function deduplicateCosmeticRules(rules) {
    if (!Array.isArray(rules) || rules.length === 0) {
      return { rules: [], exceptions: [], duplicateCount: 0, exceptedCount: 0 };
    }
    const globalExceptionSelectors = /* @__PURE__ */ new Set();
    const domainExceptionMap = /* @__PURE__ */ new Map();
    const exceptions = [];
    const seenExceptions = /* @__PURE__ */ new Set();
    for (const rule of rules) {
      if (!rule || rule.kind !== "cosmetic" || !rule.isException) continue;
      const domains = normalizeSortedList(rule.domains);
      const excludedDomains = normalizeSortedList(rule.excludedDomains);
      const selector = String(rule.selector || "").trim();
      if (!selector) continue;
      const exKey = `${domains.join(",")}|${excludedDomains.join(",")}|${selector}`;
      if (!seenExceptions.has(exKey)) {
        seenExceptions.add(exKey);
        exceptions.push({ ...rule, domains, excludedDomains, selector });
      }
      if (domains.length === 0 && excludedDomains.length === 0) {
        globalExceptionSelectors.add(selector);
      } else {
        for (const domain of domains) {
          if (!domainExceptionMap.has(domain)) {
            domainExceptionMap.set(domain, /* @__PURE__ */ new Set());
          }
          domainExceptionMap.get(domain).add(selector);
        }
      }
    }
    const seenRules = /* @__PURE__ */ new Set();
    const activeRules = [];
    let duplicateCount = 0;
    let exceptedCount = 0;
    for (const rule of rules) {
      if (!rule || rule.kind !== "cosmetic" || rule.isException) continue;
      const selector = String(rule.selector || "").trim();
      if (!selector) continue;
      if (globalExceptionSelectors.has(selector)) {
        exceptedCount += 1;
        continue;
      }
      let domains = normalizeSortedList(rule.domains);
      const excludedDomains = normalizeSortedList(rule.excludedDomains);
      if (domains.length > 0) {
        const remainingDomains = domains.filter((d) => !domainExceptionMap.get(d)?.has(selector));
        if (remainingDomains.length === 0) {
          exceptedCount += 1;
          continue;
        }
        domains = remainingDomains;
      } else {
        for (const [domain, exceptedSelectors] of domainExceptionMap.entries()) {
          if (exceptedSelectors.has(selector) && !excludedDomains.includes(domain)) {
            excludedDomains.push(domain);
          }
        }
        excludedDomains.sort();
      }
      const key = `${domains.join(",")}|${excludedDomains.join(",")}|${selector}`;
      if (seenRules.has(key)) {
        duplicateCount += 1;
        continue;
      }
      seenRules.add(key);
      activeRules.push({
        ...rule,
        domains,
        excludedDomains,
        selector
      });
    }
    return { rules: activeRules, exceptions, duplicateCount, exceptedCount };
  }

  // src/core/filter-engine/compiler.js
  function toChromeDnrRule(rule, id, { source = "bundled" } = {}) {
    const priority = assignRulePriority(rule, { source });
    const condition = {
      urlFilter: rule.urlFilter
    };
    if (Array.isArray(rule.initiatorDomains) && rule.initiatorDomains.length > 0) {
      condition.initiatorDomains = [...rule.initiatorDomains];
    }
    if (Array.isArray(rule.excludedInitiatorDomains) && rule.excludedInitiatorDomains.length > 0) {
      condition.excludedInitiatorDomains = [...rule.excludedInitiatorDomains];
    }
    if (rule.domainType) {
      condition.domainType = rule.domainType;
    }
    if (Array.isArray(rule.resourceTypes) && rule.resourceTypes.length > 0) {
      condition.resourceTypes = [...rule.resourceTypes];
    } else {
      condition.resourceTypes = ["xmlhttprequest", "sub_frame", "script", "image", "ping", "other"];
    }
    return {
      id,
      priority,
      action: { type: rule.action === "allow" ? "allow" : "block" },
      condition
    };
  }

  // src/content/ad-blocker/cosmetic-manager.js
  var DYNAMIC_STYLE_ID = "yt-auto-resume-cosmetic-style";
  var QUARANTINED_COSMETIC_SELECTORS = Object.freeze([
    "#player-ads",
    "#ad-slot",
    "ytd-ad-slot-renderer",
    "#masthead-ad",
    "ytd-rich-top-banner-renderer",
    "ytd-companion-slot-renderer",
    "ytd-action-companion-ad-renderer",
    ".ytp-ad-overlay-container",
    ".ytp-ad-overlay-image",
    ":has("
  ]);
  function isQuarantinedSelector(selector) {
    if (typeof selector !== "string") return false;
    const lower = selector.toLowerCase();
    return QUARANTINED_COSMETIC_SELECTORS.some((token) => lower.includes(token));
  }
  function matchesCosmeticHostname(rule, hostname) {
    const host = String(hostname || "").trim().toLowerCase();
    const domains = rule?.domains || [];
    const excludedDomains = rule?.excludedDomains || [];
    const matchesDomain = (target) => host === target || host && host.endsWith(`.${target}`);
    if (excludedDomains.some(matchesDomain)) {
      return false;
    }
    if (domains.length === 0) {
      return true;
    }
    if (!host) {
      return domains.includes("youtube.com");
    }
    return domains.some(matchesDomain);
  }
  function compileValidatedCosmeticRules(listText, { allowQuarantined = false } = {}) {
    const parsed = parseFilterList(listText);
    const deduped = deduplicateCosmeticRules(parsed.cosmeticRules);
    const activeRules = [];
    const rejected = [];
    for (const rule of deduped.rules) {
      if (!allowQuarantined && isQuarantinedSelector(rule.selector)) {
        rejected.push({ rule, reason: "quarantined_selector_requires_live_validation" });
        continue;
      }
      const validation = validateCosmeticSelector(rule.selector);
      if (!validation.valid) {
        rejected.push({ rule, reason: validation.reason });
        continue;
      }
      activeRules.push(rule);
    }
    return {
      activeRules,
      exceptions: deduped.exceptions,
      rejected,
      unsupported: parsed.unsupported
    };
  }
  var CosmeticManager = class {
    /**
     * @param {object} [options]
     * @param {string} [options.customRulesText='']
     * @param {boolean} [options.allowQuarantined=false]
     */
    constructor({ customRulesText = "", allowQuarantined = false } = {}) {
      this.allowQuarantined = Boolean(allowQuarantined);
      this.customRules = [];
      this.exceptions = [];
      this.rejected = [];
      this.setRules(customRulesText);
    }
    /**
     * Updates validated custom plain-CSS rules and `#@#` exceptions cleanly.
     * @param {string} rulesText
     */
    setRules(rulesText) {
      const compiled = compileValidatedCosmeticRules(rulesText, {
        allowQuarantined: this.allowQuarantined
      });
      this.customRules = compiled.activeRules;
      this.exceptions = compiled.exceptions;
      this.rejected = compiled.rejected;
      return compiled;
    }
    /**
     * Applies `#@#` exceptions matching built-in static selectors on the current document.
     * @param {string} hostname
     */
    applyBuiltInExceptions(hostname) {
      if (typeof document === "undefined") return;
      const prevExcepted = document.querySelectorAll('[data-ytar-excepted="true"]');
      prevExcepted.forEach((el) => el.removeAttribute("data-ytar-excepted"));
      for (const ex of this.exceptions) {
        if (!matchesCosmeticHostname(ex, hostname)) continue;
        if (!validateCosmeticSelector(ex.selector).valid) continue;
        try {
          const targets = document.querySelectorAll(ex.selector);
          targets.forEach((el) => el.setAttribute("data-ytar-excepted", "true"));
        } catch {
        }
      }
    }
    /**
     * Renders or removes validated custom plain-CSS rules into a single isolated style tag.
     * @param {boolean} shouldEnable
     * @param {string} hostname
     */
    syncDynamicStyle(shouldEnable, hostname) {
      if (typeof document === "undefined") return;
      const existing = document.getElementById(DYNAMIC_STYLE_ID);
      if (!shouldEnable || this.customRules.length === 0) {
        existing?.remove();
        return;
      }
      const activeSelectors = this.customRules.filter((r) => matchesCosmeticHostname(r, hostname)).map((r) => `html.${CSS_CLASSES.COSMETIC_ACTIVE} ${r.selector}`);
      if (activeSelectors.length === 0) {
        existing?.remove();
        return;
      }
      const cssText = `${activeSelectors.join(",\n")} {
  display: none !important;
}`;
      if (existing) {
        existing.textContent = cssText;
        return;
      }
      const styleEl = document.createElement("style");
      styleEl.id = DYNAMIC_STYLE_ID;
      styleEl.textContent = cssText;
      (document.head || document.documentElement)?.appendChild(styleEl);
    }
    /**
     * Synchronizes cosmetic activation classes, exception attributes, and custom rules.
     * Logs state transitions only when effective activation changes.
     * @param {Record<string, any> | null} settings
     * @param {string} [domain]
     * @returns {Promise<boolean>}
     */
    async sync(settings, domain = typeof window !== "undefined" ? window.location?.hostname || "" : "") {
      if (typeof document === "undefined" || !document.documentElement) {
        return false;
      }
      const shouldEnable = isFeatureEffective(settings, "cosmeticFiltering", domain);
      const root = document.documentElement;
      const wasEnabled = root.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE);
      if (shouldEnable) {
        root.classList.add(CSS_CLASSES.COSMETIC_ACTIVE, CSS_CLASSES.COSMETIC_TIER_PROMOTED);
        this.applyBuiltInExceptions(domain);
        this.syncDynamicStyle(true, domain);
        if (!wasEnabled) {
          await logDiagnosticEvent(DIAGNOSTIC_EVENTS.COSMETIC_FILTERING_TOGGLED, { active: true });
        }
      } else {
        this.cleanup();
        if (wasEnabled) {
          await logDiagnosticEvent(DIAGNOSTIC_EVENTS.COSMETIC_FILTERING_TOGGLED, { active: false });
        }
      }
      return shouldEnable;
    }
    /**
     * Removes cosmetic classes, exception markers, and dynamic style nodes cleanly.
     */
    cleanup() {
      if (typeof document === "undefined" || !document.documentElement) {
        return;
      }
      document.documentElement.classList.remove(
        CSS_CLASSES.COSMETIC_ACTIVE,
        CSS_CLASSES.COSMETIC_TIER_PROMOTED
      );
      document.getElementById(DYNAMIC_STYLE_ID)?.remove();
      document.querySelectorAll('[data-ytar-excepted="true"]').forEach((el) => {
        el.removeAttribute("data-ytar-excepted");
      });
    }
  };
  var defaultCosmeticManager = new CosmeticManager();

  // src/background/filter-list-manager.js
  var DEFAULT_BUNDLED_LISTS = Object.freeze([
    {
      id: "youtube_network",
      name: "YouTube & Ad Beacon Network Rules",
      version: "1.0.0",
      kind: "network",
      rulesetId: "network_ads",
      defaultEnabled: true
    },
    {
      id: "youtube_cosmetic",
      name: "YouTube Validated Promoted Card Hiding",
      version: "1.0.0",
      kind: "cosmetic",
      rulesetId: null,
      defaultEnabled: true
    }
  ]);
  function normalizeFilterListState(raw) {
    const rawLists = raw && typeof raw.lists === "object" && raw.lists !== null ? raw.lists : {};
    const lists = {};
    for (const meta of DEFAULT_BUNDLED_LISTS) {
      const storedEntry = rawLists[meta.id];
      lists[meta.id] = {
        id: meta.id,
        name: meta.name,
        version: meta.version,
        kind: meta.kind,
        rulesetId: meta.rulesetId,
        enabled: typeof storedEntry?.enabled === "boolean" ? storedEntry.enabled : meta.defaultEnabled
      };
    }
    return {
      schemaVersion: 1,
      lists,
      customExceptionsText: typeof raw?.customExceptionsText === "string" ? raw.customExceptionsText : ""
    };
  }
  function isBundledListEnabled(listState, listId) {
    const entry = listState?.lists?.[listId];
    if (typeof entry?.enabled === "boolean") {
      return entry.enabled;
    }
    const meta = DEFAULT_BUNDLED_LISTS.find((l) => l.id === listId);
    return meta ? meta.defaultEnabled : false;
  }
  async function getFilterListState() {
    try {
      if (!isExtensionContextValid() || !chrome.storage?.local) {
        return normalizeFilterListState(null);
      }
      const res = await chrome.storage.local.get(STORAGE_KEYS.FILTER_LIST_STATE);
      return normalizeFilterListState(res?.[STORAGE_KEYS.FILTER_LIST_STATE] || null);
    } catch {
      return normalizeFilterListState(null);
    }
  }
  async function saveFilterListState(nextState) {
    try {
      if (!isExtensionContextValid() || !chrome.storage?.local) {
        return false;
      }
      const normalized = normalizeFilterListState(nextState);
      await chrome.storage.local.set({ [STORAGE_KEYS.FILTER_LIST_STATE]: normalized });
      return true;
    } catch {
      return false;
    }
  }
  async function setFilterListEnabled(listId, enabled) {
    const current = await getFilterListState();
    if (!current.lists[listId]) {
      return { updated: false, state: current };
    }
    const nextState = {
      ...current,
      lists: {
        ...current.lists,
        [listId]: {
          ...current.lists[listId],
          enabled: Boolean(enabled)
        }
      }
    };
    const saved = await saveFilterListState(nextState);
    if (saved) {
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.FILTER_LIST_UPDATED, {
        listId,
        enabled: Boolean(enabled),
        version: nextState.lists[listId].version
      });
    }
    return { updated: saved, state: normalizeFilterListState(nextState) };
  }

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
  function validateExceptionRuleText(ruleText) {
    if (typeof ruleText !== "string" || !ruleText.trim()) {
      return { valid: false, reason: "empty_exception_rule" };
    }
    const parsed = parseFilterList(ruleText.trim());
    if (parsed.unsupported.length > 0) {
      return { valid: false, reason: parsed.unsupported[0].reason || "unsupported_syntax" };
    }
    if (parsed.networkRules.length === 1 && parsed.cosmeticRules.length === 0) {
      const rule = parsed.networkRules[0];
      if (rule.action !== "allow") {
        return { valid: false, reason: "only_allow_network_exceptions_permitted" };
      }
      const dnrRule = toChromeDnrRule(rule, 500, { source: "custom" });
      const check = validateDnrRule(dnrRule, { allowCoreExclusion: false });
      if (!check.valid) {
        return { valid: false, reason: check.reason };
      }
      return { valid: true, kind: "network", parsed: rule };
    }
    if (parsed.cosmeticRules.length === 1 && parsed.networkRules.length === 0) {
      const rule = parsed.cosmeticRules[0];
      if (!rule.isException) {
        return { valid: false, reason: "only_cosmetic_exceptions_permitted" };
      }
      const check = validateCosmeticSelector(rule.selector);
      if (!check.valid) {
        return { valid: false, reason: check.reason };
      }
      return { valid: true, kind: "cosmetic", parsed: rule };
    }
    return { valid: false, reason: "expected_single_exception_rule" };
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
  function compileCustomNetworkExceptions(config, startingId = 500) {
    const normalized = normalizeExceptionsConfig(config);
    const rules = [];
    let nextId = startingId;
    for (const text of normalized.customExceptionRules) {
      const res = validateExceptionRuleText(text);
      if (res.valid && res.kind === "network") {
        rules.push(toChromeDnrRule(res.parsed, nextId, { source: "custom" }));
        nextId += 1;
      }
    }
    return rules;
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

  // src/background/background.js
  var SESSION_COMPAT_ROLLBACK_KEY = "yt_auto_resume_compat_rollback";
  var inMemoryCompatRollback = false;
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
      return { enabled: false, updated: false, coreExclusionsEnabled: false };
    }
    const settings = await getSettings();
    updateCachedSettings(settings);
    const [listState, exceptions, compatRollback] = await Promise.all([
      getFilterListState(),
      getExceptionsConfig(),
      getCompatibilityRollbackState()
    ]);
    const networkAllowlisted = isFeatureSuppressedByException(exceptions, "www.youtube.com", "network");
    const effectiveSettings = settings ? {
      ...settings,
      networkFilteringEnabled: Boolean(
        settings.networkFilteringEnabled && isBundledListEnabled(listState, "youtube_network") && !networkAllowlisted
      )
    } : settings;
    if (typeof chrome.declarativeNetRequest.updateDynamicRules === "function") {
      const customNetworkAllows = compileCustomNetworkExceptions(exceptions);
      await updateDynamicExceptionRules(customNetworkAllows);
    }
    return syncStaticRulesets({ settings: effectiveSettings, compatRollback });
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
    chrome.storage?.onChanged?.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes[STORAGE_KEYS.FILTER_LIST_STATE] || changes[STORAGE_KEYS.EXCEPTIONS]) {
        syncNetworkRuleset();
      }
    });
    chrome.runtime?.onMessage?.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== "object") {
        return false;
      }
      if (message.type === "COMPATIBILITY_CIRCUIT_STATE") {
        const networkTripped = message.disabledTiers ? Boolean(message.disabledTiers.network) : Boolean(message.tripped);
        setCompatibilityRollbackState(networkTripped).then(() => syncNetworkRuleset()).then((res) => sendResponse?.(res)).catch(() => sendResponse?.({ enabled: false, updated: false, coreExclusionsEnabled: false }));
        return true;
      }
      if (message.type === "SET_FILTER_LIST_ENABLED") {
        setFilterListEnabled(message.listId, Boolean(message.enabled)).then(async (res) => {
          await syncNetworkRuleset();
          sendResponse?.(res);
        }).catch(() => sendResponse?.({ updated: false }));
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
