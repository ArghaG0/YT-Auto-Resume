import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncCosmeticFiltering, cleanupCosmeticFiltering } from '../src/content/ad-blocker/cosmetic-controller.js';
import { YouTubeAutoResumeCoordinator } from '../src/content/content.js';
import { CSS_CLASSES } from '../src/common/constants.js';
import { getDiagnosticLogs, clearDiagnosticLogs, updateCachedSettings } from '../src/common/logger.js';
import { detectInactivityPrompt } from '../src/content/auto-resume/detector.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const cssPath = path.resolve(__dirname, '../src/content/ad-blocker/cosmetic-filters.css');
const fixturePath = path.resolve(__dirname, './fixtures/youtube-ad-surfaces.html');

describe('cosmetic-filters.css & cosmetic-controller.js - Phase 2 Cosmetic Filtering', () => {
  const cosmeticCss = fs.readFileSync(cssPath, 'utf8');
  const fixtureHtml = fs.readFileSync(fixturePath, 'utf8');
  let mockStorage = {};

  function mountFixture() {
    document.documentElement.className = '';
    const parser = new DOMParser();
    const doc = parser.parseFromString(fixtureHtml, 'text/html');
    document.body.innerHTML = doc.body.innerHTML;

    const baseStyleEl = document.createElement('style');
    baseStyleEl.textContent = '.yt-block { display: block; }';
    document.head.appendChild(baseStyleEl);

    const styleEl = document.createElement('style');
    // Strip :has() rule in JSDOM style check if unsupported by nwsapi while preserving all other rules
    styleEl.textContent = cosmeticCss.split('/* 5. Grid Wrapper Collapse')[0];
    document.head.appendChild(styleEl);
  }

  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    document.documentElement.className = '';
    updateCachedSettings(null);

    mockStorage = {
      yt_auto_resume_settings: {
        enabled: true,
        autoResumeEnabled: true,
        adBlockingEnabled: true,
        cosmeticFilteringEnabled: true,
        youtubeEnabled: true,
        youtubeMusicEnabled: false,
        diagnosticsEnabled: true,
      },
      yt_auto_resume_diagnostics: [],
    };

    globalThis.chrome = {
      runtime: { id: 'mock-cosmetic-id' },
      storage: {
        local: {
          get: vi.fn(async (keys) => (typeof keys === 'string' ? { [keys]: mockStorage[keys] } : { ...mockStorage })),
          set: vi.fn(async (items) => { Object.assign(mockStorage, items); }),
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      },
    };
  });

  afterEach(async () => {
    cleanupCosmeticFiltering();
    await clearDiagnosticLogs();
  });

  it('keeps off-player ad containers visible when cosmetic filtering is inactive', () => {
    mountFixture();
    const banner = document.getElementById('top-banner');
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(false);
    expect(window.getComputedStyle(banner).display).toBe('block');
  });

  it('hides all targeted off-player ad containers when active without hiding legitimate feeds or player controls', async () => {
    mountFixture();

    const active = await syncCosmeticFiltering(mockStorage.yt_auto_resume_settings, 'www.youtube.com');
    expect(active).toBe(true);
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(true);

    // Off-player ad containers must be collapsed cleanly
    const adIds = [
      'top-banner',
      'masthead-ad',
      'feed-ad-slot',
      'search-ad-sparkles',
      'search-ad-video',
      'player-ads',
      'companion-ad',
      'display-ad',
    ];
    for (const id of adIds) {
      expect(window.getComputedStyle(document.getElementById(id)).display).toBe('none');
    }

    // Legacy non-video lower-third overlay banners must be hidden
    expect(window.getComputedStyle(document.querySelector('.ytp-ad-overlay-container')).display).toBe('none');
    expect(window.getComputedStyle(document.querySelector('.ytp-ad-overlay-image')).display).toBe('none');

    // Legitimate video items, player container, player controls, and active video overlay must remain untouched
    expect(window.getComputedStyle(document.getElementById('normal-feed-item')).display).toBe('block');
    expect(window.getComputedStyle(document.getElementById('movie_player')).display).toBe('block');
    expect(window.getComputedStyle(document.querySelector('video')).display).toBe('block');
    expect(window.getComputedStyle(document.querySelector('.ytp-chrome-top')).display).toBe('block');
    expect(window.getComputedStyle(document.querySelector('.ytp-chrome-bottom')).display).toBe('block');
    expect(window.getComputedStyle(document.querySelector('.ytp-play-button')).display).toBe('block');
    expect(window.getComputedStyle(document.querySelector('.ytp-ad-player-overlay')).display).toBe('block');
  });

  it('never hides Auto Resume inactivity dialog or #confirm-button', async () => {
    mountFixture();
    await syncCosmeticFiltering(mockStorage.yt_auto_resume_settings, 'www.youtube.com');

    const popupContainer = document.querySelector('ytd-popup-container');
    const dialog = document.querySelector('tp-yt-paper-dialog');
    const confirmBtn = document.querySelector('#confirm-button button');

    expect(window.getComputedStyle(popupContainer).display).toBe('block');
    expect(window.getComputedStyle(dialog).display).toBe('block');
    expect(window.getComputedStyle(confirmBtn).display).toBe('block');

    const detection = detectInactivityPrompt(popupContainer);
    expect(detection.status).toBe('confirmed');
  });

  it('respects adBlockingEnabled and cosmeticFilteringEnabled toggles and avoids duplicate logs', async () => {
    mountFixture();
    updateCachedSettings(mockStorage.yt_auto_resume_settings);

    // First activation logs once
    await syncCosmeticFiltering(mockStorage.yt_auto_resume_settings, 'www.youtube.com');
    await syncCosmeticFiltering(mockStorage.yt_auto_resume_settings, 'www.youtube.com');
    let logs = await getDiagnosticLogs();
    expect(logs.filter((l) => l.event === 'cosmetic_filtering_toggled').length).toBe(1);

    // Disabling cosmeticFilteringEnabled removes root class even if Auto Resume stays enabled
    await syncCosmeticFiltering({ ...mockStorage.yt_auto_resume_settings, cosmeticFilteringEnabled: false }, 'www.youtube.com');
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(false);

    // Re-enabling works cleanly, disabling adBlockingEnabled disables cosmetic too
    await syncCosmeticFiltering(mockStorage.yt_auto_resume_settings, 'www.youtube.com');
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(true);
    await syncCosmeticFiltering({ ...mockStorage.yt_auto_resume_settings, adBlockingEnabled: false }, 'www.youtube.com');
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(false);
  });

  it('preserves cosmetic state across SPA navigation and cleans up on coordinator.destroy()', async () => {
    mountFixture();
    const coordinator = new YouTubeAutoResumeCoordinator();
    await coordinator.init();

    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(true);

    // Simulate SPA navigation reset
    window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(true);

    // Clean teardown removes root class
    coordinator.destroy();
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(false);
  });

  it('contains grid-collapse :has() rule in cosmetic-filters.css cleanly isolated', () => {
    expect(cosmeticCss).toContain('html.yt-auto-resume-cosmetic-active ytd-rich-item-renderer:has(> #content > ytd-ad-slot-renderer)');
    expect(cosmeticCss).not.toContain('.ytp-chrome-bottom');
    expect(cosmeticCss).not.toContain('ytd-popup-container');
    expect(cosmeticCss).not.toContain('tp-yt-paper-dialog');
  });
});
