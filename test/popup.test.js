import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getSettings, updateCachedSettings } from '../src/common/storage.js';
import { getPopupStatusDisplay, initPopupPage } from '../src/popup/popup.js';

describe('popup.js - Toolbar Popup Logic & Dual-Capability Status UI', () => {
  let mockStorage = {};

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
      <input type="checkbox" id="master-toggle">
      <input type="checkbox" id="auto-resume-toggle">
      <input type="checkbox" id="ad-blocking-toggle">
      <button id="open-options-btn"></button>
    `;
  });

  it('initializes toggles and status display from stored settings', async () => {
    await initPopupPage();

    expect(document.getElementById('master-toggle').checked).toBe(false);
    expect(document.getElementById('auto-resume-toggle').checked).toBe(true);
    expect(document.getElementById('ad-blocking-toggle').checked).toBe(true);
    expect(document.getElementById('status-label').textContent).toBe('Extension Disabled');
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

  it('computes accurate status text for background YouTube tabs and paused engines', () => {
    const bgStatus = getPopupStatusDisplay(
      { enabled: true, autoResumeEnabled: false, adBlockingEnabled: true },
      { isYouTubeActive: false, hasBackgroundYouTubeTab: true }
    );
    expect(bgStatus.active).toBe(true);
    expect(bgStatus.label).toBe('Active in Background');
    expect(bgStatus.sublabel).toBe('Ad Blocking active (background tab)');

    const readyStatus = getPopupStatusDisplay(
      { enabled: true, autoResumeEnabled: true, adBlockingEnabled: false },
      { isYouTubeActive: false, hasBackgroundYouTubeTab: false }
    );
    expect(readyStatus.label).toBe('Ready for YouTube');
    expect(readyStatus.sublabel).toBe('Auto Resume active');
  });

  it('opens the options page when clicking Options & Logs', async () => {
    await initPopupPage();
    document.getElementById('open-options-btn').click();
    expect(chrome.runtime.openOptionsPage).toHaveBeenCalledTimes(1);
  });

  it('excludes any Auto Skip toggle or outdated planned wording in popup.html', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'src/popup/popup.html'), 'utf8');
    expect(html).not.toContain('auto-skip-toggle');
    expect(html).not.toContain('filtering planned');
    expect(html).toContain('Never clicks Skip Ad');
    expect(html).toContain('SSAI');
  });
});
