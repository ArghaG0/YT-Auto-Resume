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

  // src/common/logger.js
  var logQueue = Promise.resolve();
  async function getDiagnosticLogs() {
    if (!isExtensionContextValid()) {
      return [];
    }
    await logQueue;
    try {
      if (!isExtensionContextValid() || !chrome.storage?.local) {
        return [];
      }
      const result = await chrome.storage.local.get(STORAGE_KEYS.DIAGNOSTICS);
      return Array.isArray(result?.[STORAGE_KEYS.DIAGNOSTICS]) ? result[STORAGE_KEYS.DIAGNOSTICS] : [];
    } catch (err) {
      const isInvalidated = err instanceof Error && err.message?.includes("Extension context invalidated");
      if (!isInvalidated) {
        console.warn("[YouTube Auto Resume] Failed to get diagnostic logs:", err);
      }
      return [];
    }
  }
  async function clearDiagnosticLogs() {
    if (!isExtensionContextValid()) {
      return Promise.resolve();
    }
    logQueue = logQueue.then(async () => {
      try {
        if (!isExtensionContextValid() || !chrome.storage?.local) {
          return;
        }
        await chrome.storage.local.set({ [STORAGE_KEYS.DIAGNOSTICS]: [] });
      } catch (err) {
        const isInvalidated = err instanceof Error && err.message?.includes("Extension context invalidated");
        if (!isInvalidated) {
          console.error("[YouTube Auto Resume] Failed to clear diagnostics:", err);
        }
      }
    });
    return logQueue;
  }

  // src/options/options.js
  function getEventCategory(eventName) {
    if (typeof eventName !== "string") return "system";
    if (eventName.includes("compatibility") || eventName.includes("circuit_breaker")) {
      return "compatibility";
    }
    if (eventName.startsWith("ad_") || eventName.startsWith("in_stream_") || eventName === "cosmetic_filtering_toggled" || eventName === "network_ruleset_synced") {
      return "ad";
    }
    if (eventName.includes("prompt") || eventName.includes("continue") || eventName.includes("button_") || eventName.includes("click_") || eventName.includes("playback") || eventName.includes("retry") || eventName.includes("cooldown") || eventName.includes("evaluation_skipped")) {
      return "resume";
    }
    return "system";
  }
  function filterDiagnosticLogs(logs, filter) {
    if (!Array.isArray(logs)) return [];
    if (!filter || filter === "all") return logs;
    return logs.filter((log) => getEventCategory(log?.event) === filter);
  }
  async function initOptionsPage() {
    const autoResumeToggle = document.getElementById("auto-resume-toggle");
    const adBlockingToggle = document.getElementById("ad-blocking-toggle");
    const networkFilteringToggle = document.getElementById("network-filtering-toggle");
    const cosmeticFilteringToggle = document.getElementById("cosmetic-filtering-toggle");
    const inStreamToggle = document.getElementById("in-stream-toggle");
    const youtubeToggle = document.getElementById("youtube-toggle");
    const diagnosticsToggle = document.getElementById("diagnostics-toggle");
    const diagnosticsContainer = document.getElementById("diagnostics-console-container");
    const consoleBox = document.getElementById("console-box");
    const logCountText = document.getElementById("log-count-text");
    const copyLogsBtn = document.getElementById("copy-logs-btn");
    const clearLogsBtn = document.getElementById("clear-logs-btn");
    const resetDefaultsBtn = document.getElementById("reset-defaults-btn");
    const versionText = document.getElementById("version-text");
    const filterBtns = document.querySelectorAll(".btn-filter");
    const subToggleRows = document.querySelectorAll("[data-subtoggle-row]");
    let activeFilter = "all";
    if (versionText && typeof chrome !== "undefined" && chrome.runtime?.getManifest) {
      const manifest = chrome.runtime.getManifest();
      if (manifest?.version) {
        versionText.textContent = `v${manifest.version}`;
      }
    }
    function applySettingsToControls(settings) {
      if (autoResumeToggle) autoResumeToggle.checked = Boolean(settings.autoResumeEnabled);
      if (adBlockingToggle) adBlockingToggle.checked = Boolean(settings.adBlockingEnabled);
      if (networkFilteringToggle) networkFilteringToggle.checked = Boolean(settings.networkFilteringEnabled);
      if (cosmeticFilteringToggle) cosmeticFilteringToggle.checked = Boolean(settings.cosmeticFilteringEnabled);
      if (inStreamToggle) inStreamToggle.checked = Boolean(settings.inStreamAdHandlingEnabled);
      if (youtubeToggle) youtubeToggle.checked = Boolean(settings.youtubeEnabled);
      if (diagnosticsToggle) diagnosticsToggle.checked = Boolean(settings.diagnosticsEnabled);
      const adSubDisabled = !settings.adBlockingEnabled;
      if (networkFilteringToggle) networkFilteringToggle.disabled = adSubDisabled;
      if (cosmeticFilteringToggle) cosmeticFilteringToggle.disabled = adSubDisabled;
      if (inStreamToggle) inStreamToggle.disabled = adSubDisabled;
      subToggleRows.forEach((row) => {
        row.classList.toggle("disabled", adSubDisabled);
      });
    }
    const initialSettings = await getSettings();
    applySettingsToControls(initialSettings);
    function updateConsoleVisibility(enabled) {
      if (diagnosticsContainer) {
        diagnosticsContainer.style.display = enabled ? "flex" : "none";
      }
      if (enabled) {
        renderDiagnostics();
      }
    }
    async function renderDiagnostics() {
      if (!consoleBox) return;
      const allLogs = await getDiagnosticLogs();
      const filteredLogs = filterDiagnosticLogs(allLogs, activeFilter);
      if (logCountText) {
        logCountText.textContent = `Log History (${filteredLogs.length} / ${allLogs.length})`;
      }
      if (filteredLogs.length === 0) {
        consoleBox.innerHTML = '<p class="empty-logs">No diagnostic events matching this filter.</p>';
        return;
      }
      consoleBox.innerHTML = "";
      for (const log of filteredLogs) {
        const row = document.createElement("div");
        row.className = "log-entry";
        const timeStr = new Date(log.timestamp).toLocaleTimeString();
        const cat = getEventCategory(log.event);
        const badgeMap = {
          compatibility: { cls: "badge-compat", label: "[COMPAT]" },
          ad: { cls: "badge-ad", label: "[AD]" },
          resume: { cls: "badge-resume", label: "[RESUME]" },
          system: { cls: "badge-system", label: "[SYS]" }
        };
        const badgeInfo = badgeMap[cat] || badgeMap.system;
        const timeSpan = document.createElement("span");
        timeSpan.className = "log-time";
        timeSpan.textContent = `[${timeStr}]`;
        const badgeSpan = document.createElement("span");
        badgeSpan.className = `log-badge ${badgeInfo.cls}`;
        badgeSpan.textContent = badgeInfo.label;
        const eventSpan = document.createElement("span");
        eventSpan.className = `log-event ${log.event}`;
        eventSpan.textContent = log.event;
        const detailsSpan = document.createElement("span");
        detailsSpan.className = "log-details";
        detailsSpan.textContent = log.details ? `\u2014 ${log.details}` : "";
        row.append(timeSpan, badgeSpan, eventSpan, detailsSpan);
        consoleBox.appendChild(row);
      }
      consoleBox.scrollTop = consoleBox.scrollHeight;
    }
    updateConsoleVisibility(initialSettings.diagnosticsEnabled);
    autoResumeToggle?.addEventListener("change", async (e) => {
      await saveSettings({ autoResumeEnabled: e.target.checked });
    });
    adBlockingToggle?.addEventListener("change", async (e) => {
      const enabled = e.target.checked;
      await saveSettings({ adBlockingEnabled: enabled });
      const latest = await getSettings();
      applySettingsToControls(latest);
    });
    networkFilteringToggle?.addEventListener("change", async (e) => {
      await saveSettings({ networkFilteringEnabled: e.target.checked });
    });
    cosmeticFilteringToggle?.addEventListener("change", async (e) => {
      await saveSettings({ cosmeticFilteringEnabled: e.target.checked });
    });
    inStreamToggle?.addEventListener("change", async (e) => {
      await saveSettings({ inStreamAdHandlingEnabled: e.target.checked });
    });
    youtubeToggle?.addEventListener("change", async (e) => {
      await saveSettings({ youtubeEnabled: e.target.checked });
    });
    diagnosticsToggle?.addEventListener("change", async (e) => {
      const isChecked = e.target.checked;
      await saveSettings({ diagnosticsEnabled: isChecked });
      updateConsoleVisibility(isChecked);
    });
    filterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        filterBtns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        activeFilter = btn.getAttribute("data-filter") || "all";
        renderDiagnostics();
      });
    });
    copyLogsBtn?.addEventListener("click", async () => {
      const logs = await getDiagnosticLogs();
      if (logs.length === 0) return;
      const formatted = JSON.stringify(logs, null, 2);
      try {
        await navigator.clipboard.writeText(formatted);
        const originalText = copyLogsBtn.textContent;
        copyLogsBtn.textContent = "Copied!";
        setTimeout(() => {
          copyLogsBtn.textContent = originalText;
        }, 1500);
      } catch {
        console.warn("Failed to copy logs to clipboard");
      }
    });
    clearLogsBtn?.addEventListener("click", async () => {
      await clearDiagnosticLogs();
      await renderDiagnostics();
    });
    resetDefaultsBtn?.addEventListener("click", async () => {
      const confirmed = window.confirm("Reset all YouTube Auto Resume settings to default?");
      if (confirmed) {
        await saveSettings(DEFAULT_SETTINGS);
        applySettingsToControls(DEFAULT_SETTINGS);
        updateConsoleVisibility(DEFAULT_SETTINGS.diagnosticsEnabled);
        await clearDiagnosticLogs();
      }
    });
    if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(async (changes, areaName) => {
        if (areaName !== "local") return;
        if (changes[STORAGE_KEYS.SETTINGS]) {
          const updated = await getSettings();
          applySettingsToControls(updated);
          updateConsoleVisibility(updated.diagnosticsEnabled);
        }
        if (changes[STORAGE_KEYS.DIAGNOSTICS]) {
          renderDiagnostics();
        }
      });
    }
  }
  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initOptionsPage);
  }
})();
