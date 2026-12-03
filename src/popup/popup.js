/**
 * Popup Script for YouTube Auto Resume
 * Dual-Capability Status Display, Site Exception Toggle & Compatibility Indicator
 */

import { getSettings, saveSettings } from '../common/storage.js';
import { getExceptionsConfig, setSiteAllowlisted, isFeatureSuppressedByException } from '../content/ad-blocker/exception-manager.js';

const SESSION_COMPAT_ROLLBACK_KEY = 'yt_auto_resume_compat_rollback';

/**
 * Computes human-readable status label and sublabel for the popup header card.
 * @param {{ enabled: boolean, autoResumeEnabled: boolean, adBlockingEnabled: boolean }} settings
 * @param {{ isYouTubeActive?: boolean, hasBackgroundYouTubeTab?: boolean, siteAllowlisted?: boolean, compatRollback?: boolean }} [state={}]
 * @returns {{ active: boolean, label: string, sublabel: string, banner: string }}
 */
export function getPopupStatusDisplay(
  settings,
  {
    isYouTubeActive = false,
    hasBackgroundYouTubeTab = false,
    siteAllowlisted = false,
    compatRollback = false,
  } = {}
) {
  let banner = '';
  if (compatRollback) {
    banner = 'Compatibility guard rolled back problematic rules to protect playback.';
  } else if (siteAllowlisted) {
    banner = 'Ad Blocking paused on this site via exception allowlist (Auto Resume unaffected).';
  }

  if (!settings?.enabled) {
    return {
      active: false,
      label: 'Extension Disabled',
      sublabel: 'Toggle master switch below to enable',
      banner,
    };
  }

  const activeEngines = [];
  if (settings.autoResumeEnabled) activeEngines.push('Auto Resume');
  if (settings.adBlockingEnabled && !siteAllowlisted) activeEngines.push('Ad Blocking');

  if (activeEngines.length === 0) {
    return {
      active: false,
      label: 'Features Paused',
      sublabel: 'Enable Auto Resume or Ad Blocking below',
      banner,
    };
  }

  const engineSummary = `${activeEngines.join(' + ')} active`;

  if (isYouTubeActive) {
    return {
      active: true,
      label: 'Active on YouTube',
      sublabel: engineSummary,
      banner,
    };
  }

  if (hasBackgroundYouTubeTab) {
    return {
      active: true,
      label: 'Active in Background',
      sublabel: `${engineSummary} (background tab)`,
      banner,
    };
  }

  return {
    active: true,
    label: 'Ready for YouTube',
    sublabel: engineSummary,
    banner,
  };
}

/**
 * Initializes the popup DOM controls, status indicator, allowlist toggle, and listeners.
 */
export async function initPopupPage() {
  const masterToggle = document.getElementById('master-toggle');
  const autoResumeToggle = document.getElementById('auto-resume-toggle');
  const adBlockingToggle = document.getElementById('ad-blocking-toggle');
  const siteAllowlistRow = document.getElementById('site-allowlist-row');
  const siteAllowlistToggle = document.getElementById('site-allowlist-toggle');
  const siteAllowlistDesc = document.getElementById('site-allowlist-desc');
  const statusDot = document.getElementById('status-dot');
  const statusLabel = document.getElementById('status-label');
  const statusSublabel = document.getElementById('status-sublabel');
  const compatBanner = document.getElementById('compat-status-banner');
  const openOptionsBtn = document.getElementById('open-options-btn');
  const versionText = document.getElementById('version-text');

  if (versionText && typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
    const manifest = chrome.runtime.getManifest();
    if (manifest?.version) {
      versionText.textContent = `v${manifest.version}`;
    }
  }

  let currentSettings = await getSettings();
  let exceptionsConfig = await getExceptionsConfig();
  let compatRollback = false;

  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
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
  let activeHostname = '';

  try {
    if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (activeTab?.url) {
        const url = new URL(activeTab.url);
        activeHostname = url.hostname.toLowerCase();
        isYouTubeActive = activeHostname.includes('youtube.com');
      }

      const allYtTabs = await chrome.tabs.query({ url: '*://*.youtube.com/*' });
      if (allYtTabs && allYtTabs.length > 0) {
        hasBackgroundYouTubeTab = true;
      }
    }
  } catch {
    isYouTubeActive = false;
    hasBackgroundYouTubeTab = false;
    activeHostname = '';
  }

  const isAllowlistSupportedHost = isYouTubeActive && Boolean(activeHostname);
  if (siteAllowlistRow) {
    siteAllowlistRow.style.display = isAllowlistSupportedHost ? 'flex' : 'none';
  }
  if (siteAllowlistDesc && activeHostname) {
    siteAllowlistDesc.textContent = `Allowlist ${activeHostname}`;
  }
  if (siteAllowlistToggle && isAllowlistSupportedHost) {
    siteAllowlistToggle.checked = isFeatureSuppressedByException(exceptionsConfig, activeHostname, 'cosmetic');
  }

  function renderStatus() {
    if (!statusDot || !statusLabel) return;
    const siteAllowlisted = isAllowlistSupportedHost
      ? isFeatureSuppressedByException(exceptionsConfig, activeHostname, 'cosmetic')
      : false;
    const status = getPopupStatusDisplay(currentSettings, {
      isYouTubeActive,
      hasBackgroundYouTubeTab,
      siteAllowlisted,
      compatRollback,
    });
    statusDot.className = status.active ? 'status-dot active' : 'status-dot inactive';
    statusLabel.textContent = status.label;
    if (statusSublabel) {
      statusSublabel.textContent = status.sublabel;
    }
    if (compatBanner) {
      compatBanner.style.display = status.banner ? 'block' : 'none';
      compatBanner.textContent = status.banner;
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

  siteAllowlistToggle?.addEventListener('change', async (e) => {
    if (!activeHostname) return;
    const res = await setSiteAllowlisted(activeHostname, e.target.checked);
    exceptionsConfig = res.config;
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
