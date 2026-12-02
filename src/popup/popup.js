/**
 * Popup Script for YouTube Auto Resume
 * Dual-Capability Status Display & Independent Feature Toggles
 */

import { getSettings, saveSettings } from '../common/storage.js';

/**
 * Computes human-readable status label and sublabel for the popup header card.
 * @param {{ enabled: boolean, autoResumeEnabled: boolean, adBlockingEnabled: boolean }} settings
 * @param {{ isYouTubeActive?: boolean, hasBackgroundYouTubeTab?: boolean }} [tabState={}]
 * @returns {{ active: boolean, label: string, sublabel: string }}
 */
export function getPopupStatusDisplay(settings, { isYouTubeActive = false, hasBackgroundYouTubeTab = false } = {}) {
  if (!settings?.enabled) {
    return {
      active: false,
      label: 'Extension Disabled',
      sublabel: 'Toggle master switch below to enable',
    };
  }

  const activeEngines = [];
  if (settings.autoResumeEnabled) activeEngines.push('Auto Resume');
  if (settings.adBlockingEnabled) activeEngines.push('Ad Blocking');

  if (activeEngines.length === 0) {
    return {
      active: false,
      label: 'Features Paused',
      sublabel: 'Enable Auto Resume or Ad Blocking below',
    };
  }

  const engineSummary = `${activeEngines.join(' + ')} active`;

  if (isYouTubeActive) {
    return {
      active: true,
      label: 'Active on YouTube',
      sublabel: engineSummary,
    };
  }

  if (hasBackgroundYouTubeTab) {
    return {
      active: true,
      label: 'Active in Background',
      sublabel: `${engineSummary} (background tab)`,
    };
  }

  return {
    active: true,
    label: 'Ready for YouTube',
    sublabel: engineSummary,
  };
}

/**
 * Initializes the popup DOM controls, status indicator, and toggle listeners.
 */
export async function initPopupPage() {
  const masterToggle = document.getElementById('master-toggle');
  const autoResumeToggle = document.getElementById('auto-resume-toggle');
  const adBlockingToggle = document.getElementById('ad-blocking-toggle');
  const statusDot = document.getElementById('status-dot');
  const statusLabel = document.getElementById('status-label');
  const statusSublabel = document.getElementById('status-sublabel');
  const openOptionsBtn = document.getElementById('open-options-btn');
  const versionText = document.getElementById('version-text');

  if (versionText && typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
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
    if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (activeTab?.url) {
        const url = new URL(activeTab.url);
        isYouTubeActive = url.hostname.includes('youtube.com');
      }

      const allYtTabs = await chrome.tabs.query({ url: '*://*.youtube.com/*' });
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
    statusDot.className = status.active ? 'status-dot active' : 'status-dot inactive';
    statusLabel.textContent = status.label;
    if (statusSublabel) {
      statusSublabel.textContent = status.sublabel;
    }
  }

  renderStatus();

  masterToggle?.addEventListener('change', async (e) => {
    currentSettings = { ...currentSettings, enabled: e.target.checked };
    await saveSettings({ enabled: e.target.checked });
    renderStatus();
  });

  autoResumeToggle?.addEventListener('change', async (e) => {
    currentSettings = { ...currentSettings, autoResumeEnabled: e.target.checked };
    await saveSettings({ autoResumeEnabled: e.target.checked });
    renderStatus();
  });

  adBlockingToggle?.addEventListener('change', async (e) => {
    currentSettings = { ...currentSettings, adBlockingEnabled: e.target.checked };
    await saveSettings({ adBlockingEnabled: e.target.checked });
    renderStatus();
  });

  openOptionsBtn?.addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    }
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', initPopupPage);
}
