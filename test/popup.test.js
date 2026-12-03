import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getSettings, updateCachedSettings } from '../src/common/storage.js';
import { getExceptionsConfig } from '../src/content/ad-blocker/exception-manager.js';
import { getPopupStatusDisplay, initPopupPage } from '../src/popup/popup.js';

describe('popup.js - Toolbar Popup Logic, Allowlist & Compatibility Status UI', () => {
  let mockStorage = {};
  let mockSessionStorage = {};

  beforeEach(() => {
    updateCachedSettings(null);
    mockStorage = {
      yt_auto_resume_settings: {
        enabled: false,
        autoResumeEnabled: true,
        adBlockingEnabled: true,
        youtubeEnabled: true,
        youtubeMusicEnabled: false,
        diagnosticsEnabled: false,
      },
    };
    mockSessionStorage = {
      yt_auto_resume_compat_rollback: false,
    };

    globalThis.chrome = {
      storage: {
        local: {
          get: vi.fn(async (keys) => {
            if (typeof keys === 'string') return { [keys]: mockStorage[keys] };
            return { ...mockStorage };
          }),
          set: vi.fn(async (items) => {
            Object.assign(mockStorage, items);
          }),
        },
        session: {
          get: vi.fn(async (keys) => (typeof keys === 'string' ? { [keys]: mockSessionStorage[keys] } : { ...mockSessionStorage })),
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      },
      tabs: {
        query: vi.fn(async (queryInfo) => {
          if (queryInfo?.active) {
            return [{ url: 'https://www.youtube.com/watch?v=test' }];
          }
          if (queryInfo?.url) {
            return [{ url: 'https://www.youtube.com/watch?v=test' }];
          }
          return [];
        }),
      },
      runtime: {
        id: 'mock-popup-id',
        getManifest: () => ({ version: '1.0.1' }),
        openOptionsPage: vi.fn(),
      },
    };

    document.body.innerHTML = `
      <span id="version-text">v1.0.1</span>
      <span id="status-dot"></span>
      <span id="status-label"></span>
      <span id="status-sublabel"></span>
      <div id="compat-status-banner" style="display: none;"></div>
      <input type="checkbox" id="master-toggle">
      <input type="checkbox" id="auto-resume-toggle">
      <input type="checkbox" id="ad-blocking-toggle">
      <div id="site-allowlist-row" style="display: none;">
        <span id="site-allowlist-desc"></span>
        <input type="checkbox" id="site-allowlist-toggle">
      </div>
      <button id="open-options-btn"></button>
    `;
  });

  it('initializes toggles and status display from stored settings', async () => {
    await initPopupPage();

    expect(document.getElementById('master-toggle').checked).toBe(false);
    expect(document.getElementById('auto-resume-toggle').checked).toBe(true);
    expect(document.getElementById('ad-blocking-toggle').checked).toBe(true);
    expect(document.getElementById('status-label').textContent).toBe('Extension Disabled');
    expect(document.getElementById('site-allowlist-row').style.display).toBe('flex');
  });

  it('updates storage and status display when master, Auto Resume, and Ad Blocking toggles change', async () => {
    await initPopupPage();

    const masterToggle = document.getElementById('master-toggle');
    const autoResumeToggle = document.getElementById('auto-resume-toggle');
    const adBlockingToggle = document.getElementById('ad-blocking-toggle');
    const statusLabel = document.getElementById('status-label');
    const statusSublabel = document.getElementById('status-sublabel');

    masterToggle.checked = true;
    masterToggle.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 10));

    expect(statusLabel.textContent).toBe('Active on YouTube');
    expect(statusSublabel.textContent).toBe('Auto Resume + Ad Blocking active');

    adBlockingToggle.checked = false;
    adBlockingToggle.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 10));

    expect(statusSublabel.textContent).toBe('Auto Resume active');

    autoResumeToggle.checked = false;
    autoResumeToggle.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 10));

    expect(statusLabel.textContent).toBe('Features Paused');

    const updated = await getSettings();
    expect(updated.enabled).toBe(true);
    expect(updated.autoResumeEnabled).toBe(false);
    expect(updated.adBlockingEnabled).toBe(false);
    expect(updated.autoClickSkip).toBeUndefined();
  });

  it('handles site allowlist toggling and compatibility rollback banner display', async () => {
    mockStorage.yt_auto_resume_settings.enabled = true;
    mockSessionStorage.yt_auto_resume_compat_rollback = true;

    await initPopupPage();
    const banner = document.getElementById('compat-status-banner');
    expect(banner.style.display).toBe('block');
    expect(banner.textContent).toContain('Compatibility guard rolled back');

    const allowlistToggle = document.getElementById('site-allowlist-toggle');
    allowlistToggle.checked = true;
    allowlistToggle.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 15));

    const exceptions = await getExceptionsConfig();
    expect(exceptions.allowlistedSites).toContain('www.youtube.com');
  });

  it('computes accurate status text for background tabs, allowlist state, and paused engines', () => {
    const bgStatus = getPopupStatusDisplay(
      { enabled: true, autoResumeEnabled: false, adBlockingEnabled: true },
      { isYouTubeActive: false, hasBackgroundYouTubeTab: true }
    );
    expect(bgStatus.active).toBe(true);
    expect(bgStatus.label).toBe('Active in Background');
    expect(bgStatus.sublabel).toBe('Ad Blocking active (background tab)');

    const allowlistedStatus = getPopupStatusDisplay(
      { enabled: true, autoResumeEnabled: true, adBlockingEnabled: true },
      { isYouTubeActive: true, siteAllowlisted: true }
    );
    expect(allowlistedStatus.sublabel).toBe('Auto Resume active');
    expect(allowlistedStatus.banner).toContain('allowlist');
  });

  it('opens the options page when clicking Options & Logs', async () => {
    await initPopupPage();
    document.getElementById('open-options-btn').click();
    expect(chrome.runtime.openOptionsPage).toHaveBeenCalledTimes(1);
  });

  it('excludes Auto Skip/speedup claims and includes honest MV3/SSAI compliance wording in popup.html', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'src/popup/popup.html'), 'utf8');
    expect(html).not.toContain('auto-skip-toggle');
    expect(html).not.toContain('filtering planned');
    expect(html).not.toContain('in-stream-toggle');
    expect(html).toContain('Never clicks Skip Ad or speeds up video');
    expect(html).toContain('SSAI');
  });
});
