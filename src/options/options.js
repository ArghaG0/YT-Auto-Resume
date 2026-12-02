/**
 * Options Script for YouTube Auto Resume
 * Granular Feature Controls, Sub-Toggles, and Category-Filtered Diagnostics Console
 */

import { getSettings, saveSettings } from '../common/storage.js';
import { getDiagnosticLogs, clearDiagnosticLogs } from '../common/logger.js';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../common/constants.js';

/**
 * Maps a diagnostic event name to its console filter category.
 * @param {string} eventName
 * @returns {'compatibility' | 'ad' | 'resume' | 'system'}
 */
export function getEventCategory(eventName) {
  if (typeof eventName !== 'string') return 'system';
  if (eventName.includes('compatibility') || eventName.includes('circuit_breaker')) {
    return 'compatibility';
  }
  if (
    eventName.startsWith('ad_') ||
    eventName.startsWith('in_stream_') ||
    eventName === 'cosmetic_filtering_toggled' ||
    eventName === 'network_ruleset_synced'
  ) {
    return 'ad';
  }
  if (
    eventName.includes('prompt') ||
    eventName.includes('continue') ||
    eventName.includes('button_') ||
    eventName.includes('click_') ||
    eventName.includes('playback') ||
    eventName.includes('retry') ||
    eventName.includes('cooldown') ||
    eventName.includes('evaluation_skipped')
  ) {
    return 'resume';
  }
  return 'system';
}

/**
 * Filters diagnostic entries for the requested UI tab.
 * @param {Array<{ event: string, timestamp?: number, details?: string }>} logs
 * @param {string} filter
 */
export function filterDiagnosticLogs(logs, filter) {
  if (!Array.isArray(logs)) return [];
  if (!filter || filter === 'all') return logs;
  return logs.filter((log) => getEventCategory(log?.event) === filter);
}

/**
 * Initializes the options page toggles, sub-toggle states, diagnostics console, and listeners.
 */
export async function initOptionsPage() {
  const autoResumeToggle = document.getElementById('auto-resume-toggle');
  const adBlockingToggle = document.getElementById('ad-blocking-toggle');
  const networkFilteringToggle = document.getElementById('network-filtering-toggle');
  const cosmeticFilteringToggle = document.getElementById('cosmetic-filtering-toggle');
  const inStreamToggle = document.getElementById('in-stream-toggle');
  const youtubeToggle = document.getElementById('youtube-toggle');
  const diagnosticsToggle = document.getElementById('diagnostics-toggle');
  const diagnosticsContainer = document.getElementById('diagnostics-console-container');
  const consoleBox = document.getElementById('console-box');
  const logCountText = document.getElementById('log-count-text');
  const copyLogsBtn = document.getElementById('copy-logs-btn');
  const clearLogsBtn = document.getElementById('clear-logs-btn');
  const resetDefaultsBtn = document.getElementById('reset-defaults-btn');
  const versionText = document.getElementById('version-text');
  const filterBtns = document.querySelectorAll('.btn-filter');
  const subToggleRows = document.querySelectorAll('[data-subtoggle-row]');

  let activeFilter = 'all';

  if (versionText && typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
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
      row.classList.toggle('disabled', adSubDisabled);
    });
  }

  const initialSettings = await getSettings();
  applySettingsToControls(initialSettings);

  function updateConsoleVisibility(enabled) {
    if (diagnosticsContainer) {
      diagnosticsContainer.style.display = enabled ? 'flex' : 'none';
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

    consoleBox.innerHTML = '';
    for (const log of filteredLogs) {
      const row = document.createElement('div');
      row.className = 'log-entry';

      const timeStr = new Date(log.timestamp).toLocaleTimeString();
      const cat = getEventCategory(log.event);
      const badgeMap = {
        compatibility: { cls: 'badge-compat', label: '[COMPAT]' },
        ad: { cls: 'badge-ad', label: '[AD]' },
        resume: { cls: 'badge-resume', label: '[RESUME]' },
        system: { cls: 'badge-system', label: '[SYS]' },
      };
      const badgeInfo = badgeMap[cat] || badgeMap.system;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'log-time';
      timeSpan.textContent = `[${timeStr}]`;

      const badgeSpan = document.createElement('span');
      badgeSpan.className = `log-badge ${badgeInfo.cls}`;
      badgeSpan.textContent = badgeInfo.label;

      const eventSpan = document.createElement('span');
      eventSpan.className = `log-event ${log.event}`;
      eventSpan.textContent = log.event;

      const detailsSpan = document.createElement('span');
      detailsSpan.className = 'log-details';
      detailsSpan.textContent = log.details ? `— ${log.details}` : '';

      row.append(timeSpan, badgeSpan, eventSpan, detailsSpan);
      consoleBox.appendChild(row);
    }
    consoleBox.scrollTop = consoleBox.scrollHeight;
  }

  updateConsoleVisibility(initialSettings.diagnosticsEnabled);

  autoResumeToggle?.addEventListener('change', async (e) => {
    await saveSettings({ autoResumeEnabled: e.target.checked });
  });

  adBlockingToggle?.addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    await saveSettings({ adBlockingEnabled: enabled });
    const latest = await getSettings();
    applySettingsToControls(latest);
  });

  networkFilteringToggle?.addEventListener('change', async (e) => {
    await saveSettings({ networkFilteringEnabled: e.target.checked });
  });

  cosmeticFilteringToggle?.addEventListener('change', async (e) => {
    await saveSettings({ cosmeticFilteringEnabled: e.target.checked });
  });

  inStreamToggle?.addEventListener('change', async (e) => {
    await saveSettings({ inStreamAdHandlingEnabled: e.target.checked });
  });

  youtubeToggle?.addEventListener('change', async (e) => {
    await saveSettings({ youtubeEnabled: e.target.checked });
  });

  diagnosticsToggle?.addEventListener('change', async (e) => {
    const isChecked = e.target.checked;
    await saveSettings({ diagnosticsEnabled: isChecked });
    updateConsoleVisibility(isChecked);
  });

  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      filterBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeFilter = btn.getAttribute('data-filter') || 'all';
      renderDiagnostics();
    });
  });

  copyLogsBtn?.addEventListener('click', async () => {
    const logs = await getDiagnosticLogs();
    if (logs.length === 0) return;

    const formatted = JSON.stringify(logs, null, 2);
    try {
      await navigator.clipboard.writeText(formatted);
      const originalText = copyLogsBtn.textContent;
      copyLogsBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyLogsBtn.textContent = originalText;
      }, 1500);
    } catch {
      console.warn('Failed to copy logs to clipboard');
    }
  });

  clearLogsBtn?.addEventListener('click', async () => {
    await clearDiagnosticLogs();
    await renderDiagnostics();
  });

  resetDefaultsBtn?.addEventListener('click', async () => {
    const confirmed = window.confirm('Reset all YouTube Auto Resume settings to default?');
    if (confirmed) {
      await saveSettings(DEFAULT_SETTINGS);
      applySettingsToControls(DEFAULT_SETTINGS);
      updateConsoleVisibility(DEFAULT_SETTINGS.diagnosticsEnabled);
      await clearDiagnosticLogs();
    }
  });

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener(async (changes, areaName) => {
      if (areaName !== 'local') return;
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

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', initOptionsPage);
}
