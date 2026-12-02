import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getSettings, saveSettings, updateCachedSettings } from '../src/common/storage.js';
import { logDiagnosticEvent } from '../src/common/logger.js';
import { DEFAULT_SETTINGS, DIAGNOSTIC_EVENTS } from '../src/common/constants.js';
import { getEventCategory, filterDiagnosticLogs, initOptionsPage } from '../src/options/options.js';

describe('options.js - Settings, Sub-Toggles & Category-Filtered Diagnostics Console', () => {
  let mockStorage = {};

  beforeEach(() => {
    updateCachedSettings(null);
    mockStorage = {
      yt_auto_resume_settings: {
        enabled: true,
        autoResumeEnabled: true,
        adBlockingEnabled: true,
        networkFilteringEnabled: true,
        cosmeticFilteringEnabled: true,
        inStreamAdHandlingEnabled: false,
        youtubeEnabled: true,
        youtubeMusicEnabled: false,
        diagnosticsEnabled: true,
      },
      yt_auto_resume_diagnostics: [],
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
      runtime: {
        id: 'mock-options-id',
        getManifest: () => ({ version: '1.0.1' }),
      },
    };

    document.body.innerHTML = `
      <span id="version-text">v1.0.1</span>
      <input type="checkbox" id="auto-resume-toggle">
      <input type="checkbox" id="ad-blocking-toggle">
      <div class="sub-setting-item" data-subtoggle-row>
        <input type="checkbox" id="network-filtering-toggle">
      </div>
      <div class="sub-setting-item" data-subtoggle-row>
        <input type="checkbox" id="cosmetic-filtering-toggle">
      </div>
      <div class="sub-setting-item" data-subtoggle-row>
        <input type="checkbox" id="in-stream-toggle">
      </div>
      <input type="checkbox" id="youtube-toggle">
      <input type="checkbox" id="diagnostics-toggle">
      <div id="diagnostics-console-container" style="display: none;"></div>
      <button type="button" class="btn-filter active" data-filter="all" id="filter-all-btn">All</button>
      <button type="button" class="btn-filter" data-filter="resume" id="filter-resume-btn">Auto Resume</button>
      <button type="button" class="btn-filter" data-filter="ad" id="filter-ad-btn">Ad Blocking</button>
      <button type="button" class="btn-filter" data-filter="compatibility" id="filter-compatibility-btn">Compatibility</button>
      <div id="console-box"></div>
      <span id="log-count-text"></span>
      <button id="copy-logs-btn">Copy Logs</button>
      <button id="clear-logs-btn">Clear Logs</button>
      <button id="reset-defaults-btn">Reset All</button>
    `;
  });

  it('categorizes diagnostic events into resume, ad, compatibility, and system accurately', () => {
    expect(getEventCategory(DIAGNOSTIC_EVENTS.PROMPT_DETECTED)).toBe('resume');
    expect(getEventCategory(DIAGNOSTIC_EVENTS.CONTINUE_CLICKED)).toBe('resume');
    expect(getEventCategory(DIAGNOSTIC_EVENTS.AD_DETECTED)).toBe('ad');
    expect(getEventCategory(DIAGNOSTIC_EVENTS.COSMETIC_FILTERING_TOGGLED)).toBe('ad');
    expect(getEventCategory(DIAGNOSTIC_EVENTS.NETWORK_RULESET_SYNCED)).toBe('ad');
    expect(getEventCategory(DIAGNOSTIC_EVENTS.IN_STREAM_AD_HANDLED)).toBe('ad');
    expect(getEventCategory(DIAGNOSTIC_EVENTS.AD_COMPATIBILITY_WARNING_DETECTED)).toBe('compatibility');
    expect(getEventCategory(DIAGNOSTIC_EVENTS.AD_CIRCUIT_BREAKER_TRIGGERED)).toBe('compatibility');
    expect(getEventCategory(DIAGNOSTIC_EVENTS.AD_COMPATIBILITY_RECOVERED)).toBe('compatibility');
    expect(getEventCategory(DIAGNOSTIC_EVENTS.NAVIGATION_RESET)).toBe('system');
  });

  it('initializes toggles, saves sub-toggles independently, and disables ad sub-toggles when Ad Blocking is off', async () => {
    await initOptionsPage();

    const adBlockingToggle = document.getElementById('ad-blocking-toggle');
    const networkToggle = document.getElementById('network-filtering-toggle');
    const cosmeticToggle = document.getElementById('cosmetic-filtering-toggle');
    const inStreamToggle = document.getElementById('in-stream-toggle');

    expect(adBlockingToggle.checked).toBe(true);
    expect(networkToggle.checked).toBe(true);
    expect(networkToggle.disabled).toBe(false);
    expect(cosmeticToggle.checked).toBe(true);
    expect(inStreamToggle.checked).toBe(false);

    // Toggle sub-options
    networkToggle.checked = false;
    networkToggle.dispatchEvent(new Event('change'));
    inStreamToggle.checked = true;
    inStreamToggle.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 15));

    let settings = await getSettings();
    expect(settings.networkFilteringEnabled).toBe(false);
    expect(settings.inStreamAdHandlingEnabled).toBe(true);
    expect(settings.autoResumeEnabled).toBe(true);

    // Disable Ad Blocking -> sub-toggles become visually/interactively disabled without erasing stored choices
    adBlockingToggle.checked = false;
    adBlockingToggle.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 15));

    expect(networkToggle.disabled).toBe(true);
    expect(cosmeticToggle.disabled).toBe(true);
    expect(inStreamToggle.disabled).toBe(true);

    settings = await getSettings();
    expect(settings.adBlockingEnabled).toBe(false);
    expect(settings.cosmeticFilteringEnabled).toBe(true);
    expect(settings.autoResumeEnabled).toBe(true);
  });

  it('filters console logs across All, Auto Resume, Ad Blocking, and Compatibility tabs', async () => {
    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.PROMPT_DETECTED, 'Pause modal shown');
    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_DETECTED, 'Ad pod started');
    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_CIRCUIT_BREAKER_TRIGGERED, 'Enforcement detected');

    await initOptionsPage();
    await new Promise((r) => setTimeout(r, 15));

    const consoleBox = document.getElementById('console-box');
    const logCountText = document.getElementById('log-count-text');
    expect(logCountText.textContent).toBe('Log History (3 / 3)');

    document.getElementById('filter-compatibility-btn').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(logCountText.textContent).toBe('Log History (1 / 3)');
    expect(consoleBox.textContent).toContain('[COMPAT]');
    expect(consoleBox.textContent).toContain('ad_circuit_breaker_triggered');

    document.getElementById('filter-ad-btn').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(logCountText.textContent).toBe('Log History (1 / 3)');
    expect(consoleBox.textContent).toContain('[AD]');

    document.getElementById('filter-resume-btn').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(logCountText.textContent).toBe('Log History (1 / 3)');
    expect(consoleBox.textContent).toContain('[RESUME]');

    expect(filterDiagnosticLogs([{ event: DIAGNOSTIC_EVENTS.NETWORK_RULESET_SYNCED }], 'ad')).toHaveLength(1);
  });

  it('resets settings and sub-toggles back to defaults cleanly', async () => {
    await saveSettings({ enabled: true, youtubeEnabled: false, inStreamAdHandlingEnabled: true });
    window.confirm = vi.fn(() => true);

    await initOptionsPage();
    document.getElementById('reset-defaults-btn').click();
    await new Promise((r) => setTimeout(r, 15));

    const reset = await getSettings();
    expect(reset).toEqual(DEFAULT_SETTINGS);
    expect(document.getElementById('in-stream-toggle').checked).toBe(false);
    expect(document.getElementById('youtube-toggle').checked).toBe(true);
  });

  it('includes honest MV3/SSAI compliance disclosures and excludes Auto Skip in options.html', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'src/options/options.html'), 'utf8');
    expect(html).not.toContain('auto-skip-toggle');
    expect(html).not.toContain('filtering planned');
    expect(html).toContain('data-filter="compatibility"');
    expect(html).toContain('declarativeNetRequest');
    expect(html).toContain('SSAI');
  });
});
