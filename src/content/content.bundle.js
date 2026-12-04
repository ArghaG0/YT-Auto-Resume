(() => {
  // src/common/constants.js
  var SELECTORS = {
    POPUP_CONTAINER: "ytd-popup-container",
    PAPER_DIALOG: "tp-yt-paper-dialog",
    CONFIRM_DIALOG_RENDERER: "yt-confirm-dialog-renderer",
    CONFIRM_BUTTON: "#confirm-button",
    BUTTON_RENDERER: "yt-button-renderer",
    NATIVE_BUTTON: "button",
    TITLE: "#dialog-header h2, .title, #title",
    CONTAINER_FALLBACK: "body",
    // Ad Blocking Player & Compatibility Selectors
    MOVIE_PLAYER: "#movie_player, .html5-video-player",
    AD_OVERLAY: ".ytp-ad-player-overlay, .ytp-ad-module",
    AD_TEXT: ".ytp-ad-text",
    ERROR_SCREEN: "#error-screen, ytd-player-error-message-renderer",
    PLAYABILITY_ERROR: "yt-playability-error-supported-renderers",
    ENFORCEMENT_BANNER: "ytd-enforcement-message-view-model"
  };
  var CSS_CLASSES = {
    COSMETIC_ACTIVE: "yt-auto-resume-cosmetic-active",
    COSMETIC_TIER_PROMOTED: "yt-auto-resume-tier-promoted"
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

  // src/common/visibility.js
  function isDocumentHidden() {
    return typeof document !== "undefined" && (document.hidden === true || document.visibilityState === "hidden");
  }
  function checkVisualVisibility(element, options = {}) {
    if (!element || !element.isConnected) {
      return { isVisible: false, reason: "not_connected" };
    }
    const deferredOverlayElement = options?.deferredOverlayElement || null;
    const allowDeferredOverlay = Boolean(
      deferredOverlayElement && isDocumentHidden() && deferredOverlayElement.isConnected && deferredOverlayElement.getAttribute?.("aria-hidden") !== "true"
    );
    let current = element;
    while (current && current.nodeType === 1) {
      if (current.style) {
        const isDeferredCurrent = allowDeferredOverlay && current === deferredOverlayElement;
        if (current.style.display === "none" && !isDeferredCurrent) {
          return {
            isVisible: false,
            reason: current === element ? "inline_display_none" : "ancestor_inline_display_none",
            details: { target: current.tagName?.toLowerCase() }
          };
        }
        if (current.style.visibility === "hidden" || current.style.visibility === "collapse") {
          return {
            isVisible: false,
            reason: current === element ? "inline_visibility_hidden" : "ancestor_inline_visibility_hidden",
            details: { target: current.tagName?.toLowerCase() }
          };
        }
      }
      current = current.parentElement;
    }
    if (typeof window !== "undefined" && window.getComputedStyle) {
      const computed = window.getComputedStyle(element);
      const isDeferredSelf = allowDeferredOverlay && element === deferredOverlayElement;
      if (computed.display === "none" && !isDeferredSelf) {
        return { isVisible: false, reason: "computed_display_none" };
      }
      if (computed.visibility === "hidden" || computed.visibility === "collapse") {
        return { isVisible: false, reason: "computed_visibility_hidden" };
      }
      const opacity = parseFloat(computed.opacity);
      if (!Number.isNaN(opacity) && opacity === 0 && !isDeferredSelf) {
        return { isVisible: false, reason: "opacity_zero" };
      }
      let ancestor = element.parentElement;
      while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
        const ancestorComputed = window.getComputedStyle(ancestor);
        const isDeferredAncestor = allowDeferredOverlay && ancestor === deferredOverlayElement;
        if (ancestorComputed.display === "none" && !isDeferredAncestor) {
          return {
            isVisible: false,
            reason: "ancestor_computed_display_none",
            details: { ancestor: ancestor.tagName?.toLowerCase() }
          };
        }
        if (ancestorComputed.visibility === "hidden" || ancestorComputed.visibility === "collapse") {
          return {
            isVisible: false,
            reason: "ancestor_computed_visibility_hidden",
            details: { ancestor: ancestor.tagName?.toLowerCase() }
          };
        }
        const ancestorOpacity = parseFloat(ancestorComputed.opacity);
        if (!Number.isNaN(ancestorOpacity) && ancestorOpacity === 0 && !isDeferredAncestor) {
          return {
            isVisible: false,
            reason: "ancestor_opacity_zero",
            details: { ancestor: ancestor.tagName?.toLowerCase() }
          };
        }
        ancestor = ancestor.parentElement;
      }
    }
    if (typeof element.getBoundingClientRect === "function" && !allowDeferredOverlay) {
      const rect = element.getBoundingClientRect();
      const hasLayoutEngine = typeof document !== "undefined" && (document.body && (document.body.getBoundingClientRect?.().width > 0 || document.body.clientWidth > 0) || document.documentElement && (document.documentElement.getBoundingClientRect?.().width > 0 || document.documentElement.clientWidth > 0));
      if (hasLayoutEngine && rect.width === 0 && rect.height === 0) {
        return {
          isVisible: false,
          reason: "zero_bounding_rect",
          details: { width: rect.width, height: rect.height }
        };
      }
    }
    return { isVisible: true };
  }
  function isElementVisible(element, options = {}) {
    return checkVisualVisibility(element, options).isVisible;
  }

  // src/content/auto-resume/detector.js
  var REJECTED_KEYWORDS = [
    // Subscriptions & Deletions
    "unsubscribe",
    "d\xE9sabonner",
    "abbestellen",
    "cancelar suscripci\xF3n",
    "cancelar inscri\xE7\xE3o",
    "annulla iscrizione",
    "\u043E\u0442\u043F\u0438\u0441\u0430\u0442\u044C\u0441\u044F",
    "\u767B\u9332\u89E3\u9664",
    "\uAD6C\uB3C5 \uCDE8\uC18C",
    "\u0938\u0926\u0938\u094D\u092F\u0924\u093E \u091B\u094B\u0921\u093C\u0947\u0902",
    "delete",
    "supprimer",
    "l\xF6schen",
    "eliminar",
    "excluir",
    "elimina",
    "\u0443\u0434\u0430\u043B\u0438\u0442\u044C",
    "\u524A\u9664",
    "\uC0AD\uC81C",
    "\u0939\u091F\u093E\u090F\u0902",
    // Skip & Next Video Navigation
    "skip",
    "next video",
    "next track",
    "up next",
    "play next",
    "n\xE4chste",
    "n\xE4chstes",
    "siguiente",
    "suivant",
    "prossimo",
    "\u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0435\u0435",
    "\u6B21",
    "\uB2E4\uC74C",
    "\u0905\u0917\u0932\u093E",
    // Playback Errors & Video Unavailable
    "playback error",
    "error occurred",
    "video unavailable",
    "unavailable in your region",
    "failed to load",
    "an error",
    "une erreur",
    "ein fehler",
    "\u043E\u0448\u0438\u0431\u043A\u0430",
    "\u30A8\u30E9\u30FC",
    "\uC624\uB958",
    // Playlist & Queue Alterations
    "queue",
    "playlist",
    "clear queue",
    "replace queue",
    "replace playlist",
    "clear playlist",
    "remove from playlist",
    "save playlist",
    "warteschlange",
    "file d'attente",
    // Feedback & Reporting
    "report",
    "feedback",
    "survey"
  ];
  var INACTIVITY_KEYWORDS = [
    // English
    "video paused",
    "paused",
    "continue watching",
    "still watching",
    // Spanish
    "video pausado",
    "pausado",
    "seguir viendo",
    "contin\xFAa viendo",
    // German
    "video pausiert",
    "pausiert",
    "weitersehen",
    // Japanese
    "\u52D5\u753B\u304C\u4E00\u6642\u505C\u6B62",
    "\u4E00\u6642\u505C\u6B62",
    "\u7D9A\u304D\u3092\u8996\u8074",
    // French
    "vid\xE9o mise en pause",
    "mise en pause",
    "continuer \xE0 regarder",
    "continuer a regarder",
    // Hindi
    "\u0935\u0940\u0921\u093F\u092F\u094B \u0930\u094B\u0915 \u0926\u093F\u092F\u093E",
    "\u0930\u094B\u0915 \u0926\u093F\u092F\u093E \u0917\u092F\u093E",
    "\u0926\u0947\u0916\u0928\u093E \u091C\u093E\u0930\u0940",
    // Italian
    "video \xE8 stato messo in pausa",
    "messo in pausa",
    "continuare a guardare",
    // Portuguese
    "v\xEDdeo pausado",
    "pausado",
    "continuar assistindo",
    // Russian
    "\u0432\u0438\u0434\u0435\u043E \u043F\u0440\u0438\u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043E",
    "\u043F\u0440\u0438\u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043E",
    "\u043F\u0440\u043E\u0434\u043E\u043B\u0436\u0438\u0442\u044C \u043F\u0440\u043E\u0441\u043C\u043E\u0442\u0440",
    // Korean
    "\uB3D9\uC601\uC0C1\uC774 \uC77C\uC2DC\uC911\uC9C0",
    "\uC77C\uC2DC\uC911\uC9C0",
    "\uC774\uC5B4\uC11C \uC2DC\uCCAD"
  ];
  function detectInactivityPrompt(container) {
    if (!container) {
      return { status: "not_found" };
    }
    const confirmRenderer = container.querySelector(SELECTORS.CONFIRM_DIALOG_RENDERER);
    if (!confirmRenderer) {
      return { status: "not_found" };
    }
    const dialogText = (confirmRenderer.textContent || "").toLowerCase().trim();
    const textSnippet = dialogText.slice(0, 120);
    const paperDialog = confirmRenderer.closest(SELECTORS.PAPER_DIALOG);
    const parentDialog = paperDialog || confirmRenderer;
    const deferredOverlayElement = isDocumentHidden() && paperDialog && paperDialog.getAttribute("aria-hidden") !== "true" ? paperDialog : null;
    const visibilityOptions = deferredOverlayElement ? { deferredOverlayElement } : void 0;
    const parentVisibility = checkVisualVisibility(parentDialog, visibilityOptions);
    if (!parentVisibility.isVisible) {
      const computed = typeof window !== "undefined" && window.getComputedStyle ? window.getComputedStyle(parentDialog) : null;
      const rect = typeof parentDialog.getBoundingClientRect === "function" ? parentDialog.getBoundingClientRect() : null;
      return {
        status: "candidate_not_visible",
        promptElement: confirmRenderer,
        reason: parentVisibility.reason || "parent_dialog_not_visible",
        details: {
          rejectionTarget: "parent_dialog",
          parentTag: parentDialog.tagName?.toLowerCase(),
          ariaHidden: parentDialog.getAttribute("aria-hidden"),
          styleDisplay: parentDialog.style?.display || null,
          styleVisibility: parentDialog.style?.visibility || null,
          computedDisplay: computed?.display || null,
          computedVisibility: computed?.visibility || null,
          computedOpacity: computed?.opacity || null,
          isConnected: parentDialog.isConnected,
          rect: rect ? { width: rect.width, height: rect.height } : null,
          ...parentVisibility.details || {}
        },
        textSnippet
      };
    }
    const confirmBtn = confirmRenderer.querySelector(SELECTORS.CONFIRM_BUTTON);
    if (!confirmBtn) {
      return {
        status: "candidate_not_visible",
        promptElement: confirmRenderer,
        reason: "confirm_button_missing",
        details: {
          rejectionTarget: "confirm_button",
          confirmRendererTag: confirmRenderer.tagName?.toLowerCase(),
          ariaHidden: confirmRenderer.getAttribute("aria-hidden"),
          isConnected: confirmRenderer.isConnected
        },
        textSnippet
      };
    }
    const btnVisibility = checkVisualVisibility(confirmBtn, visibilityOptions);
    if (!btnVisibility.isVisible) {
      const computedBtn = typeof window !== "undefined" && window.getComputedStyle ? window.getComputedStyle(confirmBtn) : null;
      const rectBtn = typeof confirmBtn.getBoundingClientRect === "function" ? confirmBtn.getBoundingClientRect() : null;
      return {
        status: "candidate_not_visible",
        promptElement: confirmRenderer,
        reason: btnVisibility.reason || "confirm_button_not_visible",
        details: {
          rejectionTarget: "confirm_button",
          buttonTag: confirmBtn.tagName?.toLowerCase(),
          ariaHidden: confirmBtn.getAttribute("aria-hidden"),
          styleDisplay: confirmBtn.style?.display || null,
          styleVisibility: confirmBtn.style?.visibility || null,
          computedDisplay: computedBtn?.display || null,
          computedVisibility: computedBtn?.visibility || null,
          computedOpacity: computedBtn?.opacity || null,
          isConnected: confirmBtn.isConnected,
          rect: rectBtn ? { width: rectBtn.width, height: rectBtn.height } : null,
          ...btnVisibility.details || {}
        },
        textSnippet
      };
    }
    for (const keyword of REJECTED_KEYWORDS) {
      if (dialogText.includes(keyword)) {
        return {
          status: "ambiguous",
          promptElement: confirmRenderer,
          reason: `rejected_keyword:${keyword}`,
          textSnippet
        };
      }
    }
    const hasInactivityCue = INACTIVITY_KEYWORDS.some((keyword) => dialogText.includes(keyword));
    if (!hasInactivityCue) {
      return {
        status: "ambiguous",
        promptElement: confirmRenderer,
        reason: "lacks_inactivity_cues",
        textSnippet
      };
    }
    return {
      status: "confirmed",
      promptElement: confirmRenderer,
      textSnippet,
      deferredInBackground: Boolean(deferredOverlayElement)
    };
  }

  // src/content/auto-resume/actions.js
  var CANCEL_TERMS = ["cancel", "no", "abbruch", "annuler", "cancelar", "annulla", "\u043E\u0442\u043C\u0435\u043D\u0430", "\u30AD\u30E3\u30F3\u30BB\u30EB", "\uCDE8\uC18C", "\u0930\u0926\u094D\u0926"];
  function isCancelElement(element) {
    if (!element) return false;
    if (element.id === "cancel-button" || element.closest?.("#cancel-button")) {
      return true;
    }
    const ariaLabel = (element.getAttribute?.("aria-label") || "").toLowerCase().trim();
    const text = (element.textContent || "").toLowerCase().trim();
    return CANCEL_TERMS.some((term) => ariaLabel === term || text === term);
  }
  function resolveClickableButton(element, depth = 0, maxDepth = LIMITS.SHADOW_MAX_DEPTH, visibilityOptions = void 0) {
    if (!element || depth > maxDepth) return null;
    if (isCancelElement(element)) return null;
    const tagName = element.tagName ? element.tagName.toLowerCase() : "";
    const role = element.getAttribute ? element.getAttribute("role") : null;
    const isDirectInteractive = tagName === "button" || role === "button";
    if (isDirectInteractive) {
      const isDisabled = element.disabled || element.getAttribute("aria-disabled") === "true";
      if (checkVisualVisibility(element, visibilityOptions).isVisible && !isDisabled && !isCancelElement(element)) {
        return element;
      }
      return null;
    }
    if (element.shadowRoot) {
      const shadowNativeBtn = element.shadowRoot.querySelector(SELECTORS.NATIVE_BUTTON);
      if (shadowNativeBtn && checkVisualVisibility(shadowNativeBtn, visibilityOptions).isVisible && !shadowNativeBtn.disabled && !isCancelElement(shadowNativeBtn)) {
        return shadowNativeBtn;
      }
      const shadowRoleBtn = element.shadowRoot.querySelector('[role="button"]');
      if (shadowRoleBtn && checkVisualVisibility(shadowRoleBtn, visibilityOptions).isVisible && shadowRoleBtn.getAttribute("aria-disabled") !== "true" && !isCancelElement(shadowRoleBtn)) {
        return shadowRoleBtn;
      }
      const shadowChildren = element.shadowRoot.children || [];
      for (const child of shadowChildren) {
        const resolved = resolveClickableButton(child, depth + 1, maxDepth, visibilityOptions);
        if (resolved && !isCancelElement(resolved)) return resolved;
      }
    }
    const directNativeBtn = element.querySelector(SELECTORS.NATIVE_BUTTON);
    if (directNativeBtn && checkVisualVisibility(directNativeBtn, visibilityOptions).isVisible && !directNativeBtn.disabled && !isCancelElement(directNativeBtn)) {
      return directNativeBtn;
    }
    const directRoleBtn = element.querySelector('[role="button"]');
    if (directRoleBtn && checkVisualVisibility(directRoleBtn, visibilityOptions).isVisible && directRoleBtn.getAttribute("aria-disabled") !== "true" && !isCancelElement(directRoleBtn)) {
      return directRoleBtn;
    }
    const children = element.children || [];
    for (const child of children) {
      const resolved = resolveClickableButton(child, depth + 1, maxDepth, visibilityOptions);
      if (resolved && !isCancelElement(resolved)) return resolved;
    }
    return null;
  }
  function findContinueButton(promptElement) {
    if (!promptElement) return null;
    const paperDialog = promptElement.closest?.(SELECTORS.PAPER_DIALOG) || null;
    const visibilityOptions = isDocumentHidden() && paperDialog && paperDialog.getAttribute?.("aria-hidden") !== "true" ? { deferredOverlayElement: paperDialog } : void 0;
    const confirmBtnContainer = promptElement.querySelector(SELECTORS.CONFIRM_BUTTON);
    if (confirmBtnContainer && checkVisualVisibility(confirmBtnContainer, visibilityOptions).isVisible && !isCancelElement(confirmBtnContainer)) {
      const resolved = resolveClickableButton(confirmBtnContainer, 0, LIMITS.SHADOW_MAX_DEPTH, visibilityOptions);
      if (resolved && checkVisualVisibility(resolved, visibilityOptions).isVisible && !resolved.disabled && !isCancelElement(resolved)) {
        return resolved;
      }
    }
    return null;
  }
  function dispatchContinueAction(buttonElement) {
    if (!buttonElement) {
      return { success: false, reason: "Button element is null or undefined" };
    }
    if (isCancelElement(buttonElement)) {
      return { success: false, reason: "Refused to click cancel or negative element" };
    }
    try {
      buttonElement.click();
      return { success: true };
    } catch (err) {
      return { success: false, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  // src/content/auto-resume/deduplicator.js
  var PromptDeduplicator = class {
    /**
     * @param {number} [cooldownMs=LIMITS.COOLDOWN_MS]
     */
    constructor(cooldownMs = LIMITS.COOLDOWN_MS) {
      this.cooldownMs = cooldownMs;
      this.pendingPrompts = /* @__PURE__ */ new WeakSet();
      this.handledPrompts = /* @__PURE__ */ new WeakSet();
      this.activePrompts = /* @__PURE__ */ new Set();
      this.lastActionTimestamp = 0;
    }
    /**
     * Checks if an action can be performed on the given prompt element.
     * @param {Element} promptElement
     * @returns {boolean}
     */
    canAct(promptElement) {
      if (!promptElement) return false;
      if (this.pendingPrompts.has(promptElement)) {
        return false;
      }
      if (this.handledPrompts.has(promptElement)) {
        return false;
      }
      if (promptElement.getAttribute("data-auto-resume-handled") === "true") {
        return false;
      }
      const now = Date.now();
      if (now - this.lastActionTimestamp < this.cooldownMs) {
        return false;
      }
      return true;
    }
    /**
     * Marks a prompt element as pending playback verification.
     * Locks out concurrent duplicate clicks during the verification window.
     * @param {Element} promptElement
     */
    markPending(promptElement) {
      if (!promptElement) return;
      this.pendingPrompts.add(promptElement);
      this.activePrompts.add(promptElement);
    }
    /**
     * Checks whether a prompt is currently pending verification.
     * @param {Element} promptElement
     * @returns {boolean}
     */
    isPending(promptElement) {
      if (!promptElement) return false;
      return this.pendingPrompts.has(promptElement);
    }
    /**
     * Marks a prompt element as successfully handled and updates cooldown timestamp.
     * @param {Element} promptElement
     */
    markSuccess(promptElement) {
      if (!promptElement) return;
      this.pendingPrompts.delete(promptElement);
      this.handledPrompts.add(promptElement);
      this.activePrompts.add(promptElement);
      try {
        promptElement.setAttribute("data-auto-resume-handled", "true");
      } catch {
      }
      this.lastActionTimestamp = Date.now();
    }
    /**
     * Alias for markSuccess to maintain backward compatibility.
     * @param {Element} promptElement
     */
    markHandled(promptElement) {
      this.markSuccess(promptElement);
    }
    /**
     * Releases verification lock and strips handled attributes, allowing retries.
     * @param {Element} promptElement
     */
    unmark(promptElement) {
      if (!promptElement) return;
      this.pendingPrompts.delete(promptElement);
      this.handledPrompts.delete(promptElement);
      try {
        if (promptElement.hasAttribute("data-auto-resume-handled")) {
          promptElement.removeAttribute("data-auto-resume-handled");
        }
      } catch {
      }
    }
    /**
     * Checks if a cooldown period is currently active.
     * @returns {boolean}
     */
    isCooldownActive() {
      return Date.now() - this.lastActionTimestamp < this.cooldownMs;
    }
    /**
     * Resets all deduplication and cooldown state, cleaning up DOM markers.
     */
    reset() {
      this.lastActionTimestamp = 0;
      this.pendingPrompts = /* @__PURE__ */ new WeakSet();
      this.handledPrompts = /* @__PURE__ */ new WeakSet();
      for (const el of this.activePrompts) {
        try {
          if (el && el.removeAttribute) {
            el.removeAttribute("data-auto-resume-handled");
          }
        } catch {
        }
      }
      this.activePrompts.clear();
    }
  };

  // src/content/ad-blocker/ad-detector.js
  function deriveAdUnitId(playerElement, overlayElement) {
    if (!playerElement) return "ad-unknown";
    const textContainer = overlayElement?.querySelector?.(SELECTORS.AD_TEXT) || playerElement.querySelector(SELECTORS.AD_TEXT);
    const textContent = textContainer?.textContent?.trim?.() || "";
    const podMatch = textContent.match(/(\d+)\s*(?:of|\/)\s*(\d+)/i);
    if (podMatch) {
      return `ad-pod-${podMatch[1]}-of-${podMatch[2]}`;
    }
    const simpleBadge = overlayElement?.querySelector?.(".ytp-ad-simple-ad-badge") || playerElement.querySelector(".ytp-ad-simple-ad-badge");
    if (simpleBadge?.textContent?.trim?.()) {
      const badgeText = simpleBadge.textContent.trim().replace(/\s+/g, "-").slice(0, 20);
      return `ad-${badgeText}`;
    }
    const video = playerElement.querySelector("video");
    if (video?.src) {
      const srcKey = video.src.slice(-20).replace(/[^a-zA-Z0-9]/g, "");
      if (srcKey) return `ad-src-${srcKey}`;
    }
    return "ad-unit-default";
  }
  function detectAdState(root = document) {
    const player = root.querySelector ? root.querySelector(SELECTORS.MOVIE_PLAYER) : null;
    if (!player) {
      return { isAdPlaying: false, state: "not_found", reason: "player_not_found" };
    }
    const classList = player.classList;
    const hasAdShowing = classList.contains("ad-showing");
    const hasAdInterrupting = classList.contains("ad-interrupting");
    const hasPlayerAdClass = hasAdShowing || hasAdInterrupting;
    const overlay = player.querySelector(SELECTORS.AD_OVERLAY);
    if (!hasPlayerAdClass) {
      if (overlay && checkVisualVisibility(overlay).isVisible) {
        return {
          isAdPlaying: false,
          state: "ambiguous",
          playerElement: player,
          overlayElement: overlay,
          reason: "overlay_present_without_player_ad_class",
          details: { classList: Array.from(classList) }
        };
      }
      return { isAdPlaying: false, state: "not_found", playerElement: player };
    }
    const adUnitId = deriveAdUnitId(player, overlay);
    return {
      isAdPlaying: true,
      state: "ad_playing",
      playerElement: player,
      overlayElement: overlay || void 0,
      adUnitId,
      details: {
        hasAdShowing,
        hasAdInterrupting,
        hasOverlay: Boolean(overlay)
      }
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
  function cleanupCosmeticFiltering() {
    defaultCosmeticManager.cleanup();
  }

  // src/content/ad-blocker/compatibility-manager.js
  function isCompatibilityElementActive(el) {
    if (!el || !el.isConnected) return false;
    if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") {
      return false;
    }
    return checkVisualVisibility(el).isVisible;
  }
  function detectCompatibilityIssue(root = typeof document !== "undefined" ? document : null) {
    if (!root || typeof root.querySelector !== "function") {
      return { detected: false };
    }
    const enforcementEl = root.querySelector(SELECTORS.ENFORCEMENT_BANNER);
    if (isCompatibilityElementActive(enforcementEl)) {
      return {
        detected: true,
        type: "enforcement_warning",
        selector: SELECTORS.ENFORCEMENT_BANNER
      };
    }
    const playabilityEl = root.querySelector(SELECTORS.PLAYABILITY_ERROR);
    if (isCompatibilityElementActive(playabilityEl)) {
      return {
        detected: true,
        type: "playability_error",
        selector: SELECTORS.PLAYABILITY_ERROR
      };
    }
    const errorScreenEl = root.querySelector(SELECTORS.ERROR_SCREEN);
    if (isCompatibilityElementActive(errorScreenEl)) {
      return {
        detected: true,
        type: "player_error_screen",
        selector: SELECTORS.ERROR_SCREEN
      };
    }
    const videoEl = root.querySelector("#movie_player video, .html5-video-player video, video");
    if (videoEl && videoEl.isConnected && videoEl.error && typeof videoEl.error.code === "number") {
      return {
        detected: true,
        type: "playback_media_error",
        selector: "video",
        mediaErrorCode: videoEl.error.code
      };
    }
    return { detected: false };
  }
  var CompatibilityManager = class {
    /**
     * @param {object} [options]
     * @param {number} [options.maxTrips=LIMITS.COMPATIBILITY_MAX_TRIPS]
     * @param {(issue: { type: string, selector?: string, tripCount: number, stickyDisabled: boolean, disabledTiers: { cosmetic: boolean, network: boolean } }) => void} [options.onTrip]
     */
    constructor({ maxTrips = LIMITS.COMPATIBILITY_MAX_TRIPS, onTrip } = {}) {
      this.maxTrips = maxTrips;
      this.onTrip = typeof onTrip === "function" ? onTrip : null;
      this.circuitTripped = false;
      this.stickyDisabled = false;
      this.tripCount = 0;
      this.lastIssue = null;
      this.disabledTiers = {
        cosmetic: false,
        network: false
      };
      this.errorObserver = null;
      this.observedErrorNode = null;
    }
    /**
     * Indicates whether full unfiltered Ad Blocking is active (neither tripped nor sticky-disabled).
     * Note: Does NOT gate the independent Auto Resume subsystem.
     * @returns {boolean}
     */
    isFilteringAllowed() {
      return !this.circuitTripped && !this.stickyDisabled;
    }
    /**
     * Selective tier check: returns whether a specific ad-blocking tier ('cosmetic' | 'network')
     * remains permitted under the current compatibility state.
     * @param {'cosmetic'|'network'} tier
     * @returns {boolean}
     */
    isTierAllowed(tier) {
      if (this.stickyDisabled) return false;
      return !this.disabledTiers[tier];
    }
    /**
     * Updates selective tier rollback state based on failure type and escalation depth.
     * Enforcement warnings roll back cosmetic filtering first; persistent failures or
     * playback/navigation faults disable both cosmetic and network tiers.
     * @param {string} issueType
     */
    applySelectiveTierRollback(issueType) {
      if (issueType === "enforcement_warning" && !this.disabledTiers.cosmetic) {
        this.disabledTiers.cosmetic = true;
        return;
      }
      this.disabledTiers.cosmetic = true;
      this.disabledTiers.network = true;
    }
    /**
     * Attaches an attribute-only observer directly on #error-screen (zero subtree watching).
     * @param {Document|Element} [root=document]
     */
    attachScopedErrorObserver(root = typeof document !== "undefined" ? document : null) {
      if (!root || typeof root.querySelector !== "function" || typeof MutationObserver === "undefined") {
        return;
      }
      const errorNode = root.querySelector(SELECTORS.ERROR_SCREEN);
      if (!errorNode || !errorNode.isConnected) {
        return;
      }
      if (this.observedErrorNode === errorNode && this.errorObserver) {
        return;
      }
      if (this.errorObserver) {
        this.errorObserver.disconnect();
      }
      this.observedErrorNode = errorNode;
      this.errorObserver = new MutationObserver(() => {
        this.evaluate(root);
      });
      this.errorObserver.observe(errorNode, {
        attributes: true,
        attributeFilter: ["hidden", "style", "class", "aria-hidden"]
      });
    }
    /**
     * Records a trip event cleanly, applying selective tier rollback and invoking `onTrip`.
     * @param {{ type: string, selector?: string, [key: string]: any }} issue
     * @returns {Promise<{ tripped: boolean, issue: object }>}
     */
    async recordTrip(issue) {
      this.circuitTripped = true;
      this.tripCount += 1;
      this.applySelectiveTierRollback(issue.type);
      if (this.tripCount >= this.maxTrips) {
        this.stickyDisabled = true;
        this.disabledTiers.cosmetic = true;
        this.disabledTiers.network = true;
      }
      const payload = {
        type: issue.type,
        selector: issue.selector,
        tripCount: this.tripCount,
        stickyDisabled: this.stickyDisabled,
        disabledTiers: { ...this.disabledTiers }
      };
      this.lastIssue = payload;
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_COMPATIBILITY_WARNING_DETECTED, payload);
      if (this.onTrip) {
        try {
          await this.onTrip(payload);
        } catch (err) {
          console.error("[YouTube Auto Resume] Compatibility rollback error:", err);
        }
      }
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_CIRCUIT_BREAKER_TRIGGERED, {
        reason: issue.type,
        tripCount: this.tripCount,
        stickyDisabled: this.stickyDisabled,
        disabledTiers: { ...this.disabledTiers }
      });
      return { tripped: true, issue: payload };
    }
    /**
     * Explicitly records a watch-page SPA navigation or player-attachment fault.
     * Prevents duplicate trips if already tripped in the current page state.
     * @param {string} [reason='navigation_player_missing']
     */
    async reportNavigationFault(reason = "navigation_player_missing") {
      if (this.circuitTripped || this.stickyDisabled) {
        return { tripped: true, issue: this.lastIssue || void 0 };
      }
      return this.recordTrip({ type: "navigation_fault", selector: reason });
    }
    /**
     * Evaluates current compatibility state and trips the fail-closed circuit breaker if needed.
     * Guards against duplicate triggers on the same page state.
     * @param {Document|Element} [root=document]
     * @returns {Promise<{ tripped: boolean, issue?: object }>}
     */
    async evaluate(root = typeof document !== "undefined" ? document : null) {
      if (this.circuitTripped || this.stickyDisabled) {
        return { tripped: true, issue: this.lastIssue || void 0 };
      }
      const issue = detectCompatibilityIssue(root);
      if (!issue.detected) {
        return { tripped: false };
      }
      return this.recordTrip(issue);
    }
    /**
     * Evaluates safe recovery or escalation across SPA navigation.
     * If a warning persists across navigation after cosmetic rollback, escalates to network
     * rollback until `stickyDisabled` locks out recovery loops permanently for the session.
     * @param {Document|Element} [root=document]
     * @returns {Promise<boolean>} True if recovered to normal filtering state
     */
    async handleNavigation(root = typeof document !== "undefined" ? document : null) {
      if (this.stickyDisabled) {
        this.circuitTripped = true;
        return false;
      }
      const issue = detectCompatibilityIssue(root);
      if (issue.detected) {
        await this.recordTrip(issue);
        return false;
      }
      if (this.circuitTripped) {
        this.circuitTripped = false;
        this.disabledTiers = { cosmetic: false, network: false };
        this.lastIssue = null;
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_COMPATIBILITY_RECOVERED, {
          tripCount: this.tripCount
        });
        return true;
      }
      return false;
    }
    /**
     * Resets transient and sticky locks (e.g., on explicit user setting re-enable or destroy).
     */
    reset() {
      this.circuitTripped = false;
      this.stickyDisabled = false;
      this.tripCount = 0;
      this.lastIssue = null;
      this.disabledTiers = { cosmetic: false, network: false };
    }
    /**
     * Disconnects scoped observers and clears state.
     */
    destroy() {
      if (this.errorObserver) {
        this.errorObserver.disconnect();
        this.errorObserver = null;
      }
      this.observedErrorNode = null;
      this.reset();
    }
  };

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
  function extractCustomCosmeticExceptionsText(config) {
    const normalized = normalizeExceptionsConfig(config);
    const lines = [];
    for (const text of normalized.customExceptionRules) {
      const res = validateExceptionRuleText(text);
      if (res.valid && res.kind === "cosmetic") {
        lines.push(text.trim());
      }
    }
    return lines.join("\n");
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

  // src/content/content.js
  function getVideoDiagnostics() {
    if (typeof document === "undefined") {
      return { videoId: null, currentTime: null, duration: null, paused: null, readyState: null };
    }
    const video = document.querySelector("video");
    let videoId = null;
    try {
      if (typeof window !== "undefined" && window.location?.search) {
        videoId = new URLSearchParams(window.location.search).get("v");
      }
      if (!videoId) {
        const watchFlexy = document.querySelector("ytd-watch-flexy");
        videoId = watchFlexy?.getAttribute("video-id") || null;
      }
    } catch {
      videoId = null;
    }
    return {
      videoId,
      currentTime: video && typeof video.currentTime === "number" ? Number(video.currentTime.toFixed(2)) : null,
      duration: video && typeof video.duration === "number" && !Number.isNaN(video.duration) ? Number(video.duration.toFixed(2)) : null,
      paused: video ? video.paused : null,
      readyState: video ? video.readyState : null
    };
  }
  var YouTubeAutoResumeCoordinator = class {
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
      this.observedPlayer = null;
      this.playerObserver = null;
      this.playerBootstrapObserver = null;
      this.lastLoggedAdUnitId = null;
      this.cosmeticManager = new CosmeticManager();
      this.auxStorageListener = null;
      this.compatibilityManager = new CompatibilityManager({
        onTrip: (issue) => {
          this.lastLoggedAdUnitId = null;
          if (!this.compatibilityManager.isTierAllowed("cosmetic")) {
            this.cosmeticManager.cleanup();
          }
          this.notifyCompatibilityState(Boolean(issue?.disabledTiers?.network), issue?.disabledTiers);
        }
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
        if (isExtensionContextValid() && typeof chrome !== "undefined" && typeof chrome.runtime?.sendMessage === "function") {
          const res = chrome.runtime.sendMessage({
            type: "COMPATIBILITY_CIRCUIT_STATE",
            tripped,
            ...disabledTiers ? { disabledTiers } : {}
          });
          if (res && typeof res.catch === "function") {
            res.catch(() => {
            });
          }
        }
      } catch {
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
        version: "1.0.1",
        enabled: this.settings?.enabled
      });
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
          youtubeEnabled: newSettings.youtubeEnabled
        });
        if (!this.settings.enabled) {
          this.deduplicator.reset();
          this.lastLoggedAdUnitId = null;
        }
      });
      if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
        this.auxStorageListener = (changes, areaName) => {
          if (areaName !== "local") return;
          if (changes[STORAGE_KEYS.FILTER_LIST_STATE] || changes[STORAGE_KEYS.EXCEPTIONS]) {
            this.syncAdBlockingState();
          }
        };
        chrome.storage.onChanged.addListener(this.auxStorageListener);
      }
      this.setupNavigationListeners();
      this.setupVisibilityTracking();
      this.startObservation();
      await this.startPlayerObservation();
    }
    /**
     * Tracks tab occlusion state (minimized vs visible window).
     */
    setupVisibilityTracking() {
      if (typeof document === "undefined") return;
      this.visibilityListener = () => {
        if (!isExtensionContextValid()) {
          this.destroy();
          return;
        }
        const isHidden = document.hidden || document.visibilityState === "hidden";
        logDiagnosticEvent(
          isHidden ? DIAGNOSTIC_EVENTS.WINDOW_OCCLUDED : DIAGNOSTIC_EVENTS.WINDOW_RESTORED,
          { visibilityState: document.visibilityState, hidden: document.hidden }
        );
        const popupContainer = document.querySelector(SELECTORS.POPUP_CONTAINER);
        if (popupContainer && popupContainer.isConnected) {
          this.evaluatePrompt(popupContainer);
        }
      };
      document.addEventListener("visibilitychange", this.visibilityListener);
    }
    /**
     * Synchronizes cosmetic filtering with user settings and CompatibilityManager safety gate.
     * @returns {Promise<boolean>}
     */
    async syncAdBlockingState() {
      if (!this.compatibilityManager.isTierAllowed("cosmetic")) {
        this.cosmeticManager.cleanup();
        return false;
      }
      const hostname = typeof window !== "undefined" ? window.location?.hostname || "" : "";
      const [listState, exceptions] = await Promise.all([
        getFilterListState(),
        getExceptionsConfig()
      ]);
      const cosmeticListEnabled = isBundledListEnabled(listState, "youtube_cosmetic");
      const suppressedByException = isFeatureSuppressedByException(exceptions, hostname, "cosmetic");
      this.cosmeticManager.setRules(extractCustomCosmeticExceptionsText(exceptions));
      const effectiveSettings = this.settings && (!cosmeticListEnabled || suppressedByException) ? { ...this.settings, cosmeticFilteringEnabled: false } : this.settings;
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
      if (typeof window === "undefined") return;
      this.navFinishListener = () => this.handleSpaNavigation("yt-navigate-finish");
      this.navDataListener = () => this.handleSpaNavigation("yt-page-data-updated");
      window.addEventListener("yt-navigate-finish", this.navFinishListener);
      window.addEventListener("yt-page-data-updated", this.navDataListener);
    }
    /**
     * Scopes observation to <ytd-popup-container>.
     */
    startObservation() {
      if (typeof document === "undefined") return;
      const popupContainer = document.querySelector(SELECTORS.POPUP_CONTAINER);
      if (popupContainer && popupContainer.isConnected) {
        this.attachScopedObserver(popupContainer);
        return;
      }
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
        subtree: true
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
        attributeFilter: ["style", "class", "aria-hidden", "opened"]
      });
      logDiagnosticEvent(DIAGNOSTIC_EVENTS.CONTAINER_OBSERVED);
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
      let containsDialogInjection = false;
      if (Array.isArray(mutations)) {
        for (const m of mutations) {
          if (m.addedNodes && m.addedNodes.length > 0) {
            for (const node of m.addedNodes) {
              if (node.nodeType === 1) {
                const tag = (node.tagName || "").toLowerCase();
                if (tag === "yt-confirm-dialog-renderer" || tag === "tp-yt-paper-dialog" || node.querySelector?.(SELECTORS.CONFIRM_DIALOG_RENDERER)) {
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
      if (typeof document === "undefined") return true;
      const video = document.querySelector("video");
      if (!video) {
        return true;
      }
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
          video.removeEventListener("playing", onPlaying);
          video.removeEventListener("timeupdate", onTimeUpdate);
        };
        timer = setTimeout(() => {
          cleanup();
          resolve(!video.paused);
        }, timeoutMs);
        video.addEventListener("playing", onPlaying, { once: true });
        video.addEventListener("timeupdate", onTimeUpdate);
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
      if (detection.status === "confirmed" && detection.promptElement) {
        if (!isFeatureEffective(this.settings, "autoResume")) {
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
            childrenCount: detection.promptElement.children.length
          });
          return;
        }
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.BUTTON_RESOLVED_SHADOW, {
          buttonId: button.id || "confirm-button",
          selector: "#confirm-button button",
          tag: button.tagName?.toLowerCase(),
          role: button.getAttribute("role") || void 0
        });
        this.isProcessing = true;
        this.deduplicator.markPending(detection.promptElement);
        try {
          await logDiagnosticEvent(DIAGNOSTIC_EVENTS.PROMPT_DETECTED, {
            textSnippet: detection.textSnippet,
            status: "confirmed",
            ...detection.deferredInBackground ? { deferredInBackground: true } : {}
          });
          let attempt = 0;
          let resumed = false;
          while (attempt < LIMITS.MAX_RETRIES && !resumed) {
            attempt++;
            if (attempt > 1) {
              await logDiagnosticEvent(DIAGNOSTIC_EVENTS.RETRY_ATTEMPTED, { attempt });
            }
            const activeBtn = attempt === 1 ? button : findContinueButton(detection.promptElement);
            if (!activeBtn) {
              await logDiagnosticEvent(DIAGNOSTIC_EVENTS.BUTTON_NOT_FOUND, { attempt });
              break;
            }
            const videoBefore = getVideoDiagnostics();
            const actionResult = dispatchContinueAction(activeBtn);
            if (!actionResult.success) {
              await logDiagnosticEvent(DIAGNOSTIC_EVENTS.CLICK_DISPATCH_FAILED, {
                attempt,
                reason: actionResult.reason,
                videoBefore
              });
              if (attempt < LIMITS.MAX_RETRIES) {
                await new Promise((r) => setTimeout(r, LIMITS.RETRY_DELAY_MS));
              }
              continue;
            }
            await logDiagnosticEvent(DIAGNOSTIC_EVENTS.CONTINUE_CLICKED, {
              attempt,
              buttonId: activeBtn.id || "confirm-button",
              selector: "#confirm-button button",
              videoBefore
            });
            resumed = await this.verifyPlaybackResumption(LIMITS.VERIFICATION_TIMEOUT_MS);
            const videoAfter = getVideoDiagnostics();
            const parentPaperDialog = detection.promptElement.closest?.(SELECTORS.PAPER_DIALOG);
            const dialogDismissed = !detection.promptElement.isConnected || parentPaperDialog?.getAttribute("aria-hidden") === "true" || !isElementVisible(detection.promptElement);
            if (resumed) {
              this.deduplicator.markSuccess(detection.promptElement);
              await logDiagnosticEvent(DIAGNOSTIC_EVENTS.PLAYBACK_VERIFIED, {
                attempt,
                videoBefore,
                videoAfter,
                dialogDismissed
              });
              break;
            } else {
              await logDiagnosticEvent(DIAGNOSTIC_EVENTS.PLAYBACK_VERIFY_FAILED, {
                attempt,
                videoBefore,
                videoAfter,
                dialogDismissed
              });
              if (attempt < LIMITS.MAX_RETRIES) {
                await new Promise((r) => setTimeout(r, LIMITS.RETRY_DELAY_MS));
              }
            }
          }
          if (!resumed) {
            this.deduplicator.unmark(detection.promptElement);
            await logDiagnosticEvent(DIAGNOSTIC_EVENTS.RETRY_EXHAUSTED, { attempts: attempt });
          }
        } catch (err) {
          this.deduplicator.unmark(detection.promptElement);
          await logDiagnosticEvent(DIAGNOSTIC_EVENTS.ACTION_EXECUTION_ERROR, {
            error: err instanceof Error ? err.message : String(err)
          });
          console.error("[YouTube Auto Resume] Action execution error:", err);
        } finally {
          this.isProcessing = false;
        }
      } else if (detection.status === "candidate_not_visible") {
        if (detection.promptElement && !this.deduplicator.canAct(detection.promptElement) && !this.deduplicator.isPending(detection.promptElement) && !this.deduplicator.isCooldownActive()) {
          this.deduplicator.unmark(detection.promptElement);
        }
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.PROMPT_CANDIDATE_NOT_VISIBLE, {
          reason: detection.reason,
          textSnippet: detection.textSnippet,
          ...detection.details || {}
        });
      } else if (detection.status === "ambiguous") {
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AMBIGUOUS_PROMPT_IGNORED, {
          textSnippet: detection.textSnippet,
          reason: detection.reason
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
      if (typeof document === "undefined") return false;
      const currentInDom = document.querySelector(SELECTORS.MOVIE_PLAYER);
      if (this.observedPlayer && (!this.observedPlayer.isConnected || currentInDom && currentInDom !== this.observedPlayer)) {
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
      if (typeof document === "undefined") return Promise.resolve();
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
        subtree: true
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
      this.playerObserver.observe(player, {
        attributes: true,
        attributeFilter: ["class"]
      });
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
      if (!isFeatureEffective(this.settings, "adBlocking")) {
        return;
      }
      const compat = await this.compatibilityManager.evaluate();
      if (compat.tripped) {
        return;
      }
      const detection = detectAdState();
      if (detection.state === "not_found") {
        if (this.lastLoggedAdUnitId) {
          const prevUnitId = this.lastLoggedAdUnitId;
          this.lastLoggedAdUnitId = null;
          await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_ENDED, { adUnitId: prevUnitId });
        }
        return;
      }
      if (detection.state === "ambiguous") {
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_AMBIGUOUS_STATE_IGNORED, {
          reason: detection.reason,
          details: detection.details
        });
        return;
      }
      if (detection.state === "ad_playing" && detection.adUnitId && this.lastLoggedAdUnitId !== detection.adUnitId) {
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
      if (this.auxStorageListener && typeof chrome !== "undefined" && chrome.storage?.onChanged) {
        chrome.storage.onChanged.removeListener(this.auxStorageListener);
        this.auxStorageListener = null;
      }
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      if (this.visibilityListener && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", this.visibilityListener);
        this.visibilityListener = null;
      }
      if (this.navFinishListener && typeof window !== "undefined") {
        window.removeEventListener("yt-navigate-finish", this.navFinishListener);
        this.navFinishListener = null;
      }
      if (this.navDataListener && typeof window !== "undefined") {
        window.removeEventListener("yt-page-data-updated", this.navDataListener);
        this.navDataListener = null;
      }
      this.deduplicator.reset();
      this.isProcessing = false;
      this.debounceStartTime = 0;
      this.isInitialized = false;
    }
  };
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    if (isExtensionContextValid() && chrome.storage?.local) {
      console.log("[YouTube Auto Resume] Content script initialized v1.0.1");
      const coordinator = new YouTubeAutoResumeCoordinator();
      coordinator.init();
    }
  }
})();
