import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  QUARANTINED_COSMETIC_SELECTORS,
  isQuarantinedSelector,
  compileValidatedCosmeticRules,
  CosmeticManager,
  syncCosmeticFiltering,
  cleanupCosmeticFiltering,
} from '../src/content/ad-blocker/cosmetic-manager.js';
import { YouTubeAutoResumeCoordinator } from '../src/content/content.js';
import { CSS_CLASSES } from '../src/common/constants.js';
import { getDiagnosticLogs, clearDiagnosticLogs, updateCachedSettings } from '../src/common/logger.js';
import { detectInactivityPrompt } from '../src/content/auto-resume/detector.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const cssPath = path.resolve(__dirname, '../src/content/ad-blocker/cosmetic-filters.css');
const fixturePath = path.resolve(__dirname, './fixtures/youtube-ad-surfaces.html');

describe('cosmetic-filters.css & cosmetic-manager.js - Phase 4 Validated Cosmetic Filtering', () => {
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
    styleEl.textContent = cosmeticCss;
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

  it('keeps all surfaces visible when cosmetic filtering is inactive', () => {
    mountFixture();
    const promoted = document.getElementById('search-ad-video');
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(false);
    expect(window.getComputedStyle(promoted).display).toBe('block');
  });

  it('quarantines high-risk slot/wrapper/overlay selectors out of cosmetic-filters.css', () => {
    const activeCssRules = cosmeticCss.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const token of QUARANTINED_COSMETIC_SELECTORS) {
      expect(activeCssRules).not.toContain(token);
      expect(isQuarantinedSelector(token)).toBe(true);
    }

    expect(activeCssRules).not.toContain('.ytp-chrome-bottom');
    expect(activeCssRules).not.toContain('ytd-popup-container');
    expect(activeCssRules).not.toContain('tp-yt-paper-dialog');
  });

  it('hides only non-quarantined promoted renderers while leaving quarantined slots, controls & feeds visible', async () => {
    mountFixture();

    const active = await syncCosmeticFiltering(mockStorage.yt_auto_resume_settings, 'www.youtube.com');
    expect(active).toBe(true);
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(true);
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_TIER_PROMOTED)).toBe(true);

    // Non-quarantined promoted renderers hide cleanly
    expect(window.getComputedStyle(document.getElementById('search-ad-sparkles')).display).toBe('none');
    expect(window.getComputedStyle(document.getElementById('search-ad-video')).display).toBe('none');
    expect(window.getComputedStyle(document.getElementById('display-ad')).display).toBe('none');

    // Quarantined slot/wrapper/overlay containers stay untouched by default pending live Chrome validation
    const quarantinedIds = ['top-banner', 'masthead-ad', 'feed-ad-slot', 'player-ads', 'companion-ad'];
    for (const id of quarantinedIds) {
      expect(window.getComputedStyle(document.getElementById(id)).display).toBe('block');
    }
    expect(window.getComputedStyle(document.querySelector('.ytp-ad-overlay-container')).display).toBe('block');
    expect(window.getComputedStyle(document.querySelector('.ytp-ad-overlay-image')).display).toBe('block');

    // Legitimate video feeds, player controls, and active player overlays remain visible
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

  it('rejects quarantined/protected selectors in compileValidatedCosmeticRules and supports #@# exceptions cleanly', async () => {
    const compiled = compileValidatedCosmeticRules([
      'youtube.com###player-ads',
      'youtube.com##ytd-ad-slot-renderer',
      'youtube.com##ytd-popup-container',
      'youtube.com##.custom-safe-promo',
      'youtube.com#@#.excepted-promo',
    ].join('\n'));

    expect(compiled.rejected).toHaveLength(3);
    expect(compiled.activeRules).toHaveLength(1);
    expect(compiled.activeRules[0].selector).toBe('.custom-safe-promo');
    expect(compiled.exceptions).toHaveLength(1);

    mountFixture();
    const customPromo = document.createElement('div');
    customPromo.className = 'custom-safe-promo yt-block';
    document.body.appendChild(customPromo);

    const manager = new CosmeticManager({
      customRulesText: [
        'youtube.com##.custom-safe-promo',
        'www.youtube.com#@#ytd-promoted-video-renderer',
      ].join('\n'),
    });

    await manager.sync(mockStorage.yt_auto_resume_settings, 'www.youtube.com');

    // Custom rule injects isolated <style> and hides .custom-safe-promo
    expect(document.getElementById('yt-auto-resume-cosmetic-style')).not.toBeNull();
    expect(window.getComputedStyle(customPromo).display).toBe('none');

    // Built-in ytd-promoted-video-renderer is exempted via #@# -> marked excepted and stays visible!
    const exceptedPromo = document.getElementById('search-ad-video');
    expect(exceptedPromo.getAttribute('data-ytar-excepted')).toBe('true');
    expect(window.getComputedStyle(exceptedPromo).display).toBe('block');

    manager.cleanup();
    expect(document.getElementById('yt-auto-resume-cosmetic-style')).toBeNull();
    expect(exceptedPromo.hasAttribute('data-ytar-excepted')).toBe(false);
  });

  it('respects adBlockingEnabled and cosmeticFilteringEnabled toggles and avoids duplicate logs', async () => {
    mountFixture();
    updateCachedSettings(mockStorage.yt_auto_resume_settings);

    await syncCosmeticFiltering(mockStorage.yt_auto_resume_settings, 'www.youtube.com');
    await syncCosmeticFiltering(mockStorage.yt_auto_resume_settings, 'www.youtube.com');
    const logs = await getDiagnosticLogs();
    expect(logs.filter((l) => l.event === 'cosmetic_filtering_toggled').length).toBe(1);

    await syncCosmeticFiltering({ ...mockStorage.yt_auto_resume_settings, cosmeticFilteringEnabled: false }, 'www.youtube.com');
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(false);
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_TIER_PROMOTED)).toBe(false);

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
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_TIER_PROMOTED)).toBe(true);

    window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(true);

    coordinator.destroy();
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE)).toBe(false);
    expect(document.documentElement.classList.contains(CSS_CLASSES.COSMETIC_TIER_PROMOTED)).toBe(false);
  });
});
