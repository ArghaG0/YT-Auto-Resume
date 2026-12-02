(() => {
  // src/common/constants.js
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

  // src/common/storage.js
  var settingsCache = null;
  var settingsWriteQueue = Promise.resolve();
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

  // src/popup/popup.js
  function getPopupStatusDisplay(settings, { isYouTubeActive = false, hasBackgroundYouTubeTab = false } = {}) {
    if (!settings?.enabled) {
      return {
        active: false,
        label: "Extension Disabled",
        sublabel: "Toggle master switch below to enable"
      };
    }
    const activeEngines = [];
    if (settings.autoResumeEnabled) activeEngines.push("Auto Resume");
    if (settings.adBlockingEnabled) activeEngines.push("Ad Blocking");
    if (activeEngines.length === 0) {
      return {
        active: false,
        label: "Features Paused",
        sublabel: "Enable Auto Resume or Ad Blocking below"
      };
    }
    const engineSummary = `${activeEngines.join(" + ")} active`;
    if (isYouTubeActive) {
      return {
        active: true,
        label: "Active on YouTube",
        sublabel: engineSummary
      };
    }
    if (hasBackgroundYouTubeTab) {
      return {
        active: true,
        label: "Active in Background",
        sublabel: `${engineSummary} (background tab)`
      };
    }
    return {
      active: true,
      label: "Ready for YouTube",
      sublabel: engineSummary
    };
  }
  async function initPopupPage() {
    const masterToggle = document.getElementById("master-toggle");
    const autoResumeToggle = document.getElementById("auto-resume-toggle");
    const adBlockingToggle = document.getElementById("ad-blocking-toggle");
    const statusDot = document.getElementById("status-dot");
    const statusLabel = document.getElementById("status-label");
    const statusSublabel = document.getElementById("status-sublabel");
    const openOptionsBtn = document.getElementById("open-options-btn");
    const versionText = document.getElementById("version-text");
    if (versionText && typeof chrome !== "undefined" && chrome.runtime?.getManifest) {
      const manifest = chrome.runtime.getManifest();
      if (manifest?.version) {
        versionText.textContent = `v${manifest.version}`;
      }
    }
    let currentSettings = await getSettings();
    if (masterToggle) masterToggle.checked = currentSettings.enabled;
    if (autoResumeToggle) autoResumeToggle.checked = currentSettings.autoResumeEnabled;
    if (adBlockingToggle) adBlockingToggle.checked = currentSettings.adBlockingEnabled;
    let isYouTubeActive = false;
    let hasBackgroundYouTubeTab = false;
    try {
      if (typeof chrome !== "undefined" && chrome.tabs?.query) {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (activeTab?.url) {
          const url = new URL(activeTab.url);
          isYouTubeActive = url.hostname.includes("youtube.com");
        }
        const allYtTabs = await chrome.tabs.query({ url: "*://*.youtube.com/*" });
        if (allYtTabs && allYtTabs.length > 0) {
          hasBackgroundYouTubeTab = true;
        }
      }
    } catch {
      isYouTubeActive = false;
      hasBackgroundYouTubeTab = false;
    }
    function renderStatus() {
      if (!statusDot || !statusLabel) return;
      const status = getPopupStatusDisplay(currentSettings, { isYouTubeActive, hasBackgroundYouTubeTab });
      statusDot.className = status.active ? "status-dot active" : "status-dot inactive";
      statusLabel.textContent = status.label;
      if (statusSublabel) {
        statusSublabel.textContent = status.sublabel;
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
