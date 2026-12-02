import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getSettings, saveSettings, isExtensionContextValid, isFeatureEffective } from '../src/common/storage.js';
import { logDiagnosticEvent, getDiagnosticLogs, clearDiagnosticLogs, updateCachedSettings } from '../src/common/logger.js';
import { DEFAULT_SETTINGS, LIMITS } from '../src/common/constants.js';

describe('storage.js & logger.js - Storage and Bounded Diagnostics', () => {
  let mockStorage = {};

  beforeEach(() => {
    mockStorage = {};
    updateCachedSettings(null);
    // Setup mock chrome.runtime and chrome.storage.local
    globalThis.chrome = {
      runtime: {
        id: 'mock-extension-id',
      },
      storage: {
        local: {
          get: vi.fn(async (keys) => {
            if (typeof keys === 'string') {
              return { [keys]: mockStorage[keys] };
            }
            return { ...mockStorage };
          }),
          set: vi.fn(async (items) => {
            Object.assign(mockStorage, items);
          }),
        },
      },
    };
  });

  it('correctly verifies extension context validity', () => {
    expect(isExtensionContextValid()).toBe(true);

    // When runtime ID is missing
    delete globalThis.chrome.runtime.id;
    expect(isExtensionContextValid()).toBe(false);

    // When runtime is undefined
    delete globalThis.chrome.runtime;
    delete globalThis.chrome.storage;
    expect(isExtensionContextValid()).toBe(false);

    // When chrome global is undefined
    const originalChrome = globalThis.chrome;
    delete globalThis.chrome;
    expect(isExtensionContextValid()).toBe(false);
    globalThis.chrome = originalChrome;
  });

  it('returns default settings when storage is empty', async () => {
    const settings = await getSettings();
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it('saves and updates settings partially', async () => {
    const saveResult = await saveSettings({ enabled: true, diagnosticsEnabled: true });
    expect(saveResult).toBe(true);

    const updated = await getSettings();
    expect(updated.enabled).toBe(true);
    expect(updated.diagnosticsEnabled).toBe(true);
    expect(updated.youtubeEnabled).toBe(true); // preserved default
  });

  it('falls back safely when stored settings are corrupted or malformed', async () => {
    mockStorage['yt_auto_resume_settings'] = 'invalid-json-string';
    const settings = await getSettings();
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it('gracefully suppresses warnings and returns default settings on Extension context invalidated', async () => {
    const warnSpy = vi.spyOn(console, 'warn');
    globalThis.chrome.storage.local.get = vi.fn().mockRejectedValue(new Error('Extension context invalidated.'));

    const settings = await getSettings();
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it('bails out safely without calling storage when context is invalid', async () => {
    delete globalThis.chrome.runtime.id;

    const settings = await getSettings();
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(globalThis.chrome.storage.local.get).not.toHaveBeenCalled();

    const saveResult = await saveSettings({ enabled: true });
    expect(saveResult).toBe(false);
    expect(globalThis.chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it('records diagnostic logs only when diagnosticsEnabled is true', async () => {
    // When disabled (default)
    await logDiagnosticEvent('prompt_detected', 'testing');
    let logs = await getDiagnosticLogs();
    expect(logs.length).toBe(0);

    // Enable diagnostics
    await saveSettings({ diagnosticsEnabled: true });
    await logDiagnosticEvent('prompt_detected', 'first event');
    logs = await getDiagnosticLogs();
    expect(logs.length).toBe(1);
    expect(logs[0].event).toBe('prompt_detected');
    expect(logs[0].details).toBe('first event');
  });

  it('uses in-memory cached settings to eliminate redundant storage reads in logger', async () => {
    updateCachedSettings({ diagnosticsEnabled: true });

    await logDiagnosticEvent('cached_event', 'cached_details');

    const logs = await getDiagnosticLogs();
    expect(logs.length).toBe(1);
    expect(logs[0].event).toBe('cached_event');
  });

  it('silently ignores diagnostic logging when context is invalidated', async () => {
    updateCachedSettings({ diagnosticsEnabled: true });
    delete globalThis.chrome.runtime.id;

    await logDiagnosticEvent('ignored_event', 'should not throw');

    expect(globalThis.chrome.storage.local.get).not.toHaveBeenCalled();
  });

  it('enforces FIFO ring buffer strictly capped at LIMITS.MAX_DIAGNOSTICS_ENTRIES (50)', async () => {
    await saveSettings({ diagnosticsEnabled: true });

    // Insert 60 events
    for (let i = 1; i <= 60; i++) {
      await logDiagnosticEvent('event_batch', `event_${i}`);
    }

    const logs = await getDiagnosticLogs();
    expect(logs.length).toBe(LIMITS.MAX_DIAGNOSTICS_ENTRIES); // exactly 50
    expect(logs[0].details).toBe('event_11'); // oldest 10 dropped
    expect(logs[logs.length - 1].details).toBe('event_60'); // newest preserved
  });

  it('clears diagnostic logs when clearDiagnosticLogs() is invoked', async () => {
    await saveSettings({ diagnosticsEnabled: true });
    await logDiagnosticEvent('test_event');

    let logs = await getDiagnosticLogs();
    expect(logs.length).toBe(1);

    await clearDiagnosticLogs();
    logs = await getDiagnosticLogs();
    expect(logs.length).toBe(0);
  });

  it('correctly evaluates effective feature states via isFeatureEffective', () => {
    const baseSettings = {
      enabled: true,
      autoResumeEnabled: true,
      adBlockingEnabled: true,
      cosmeticFilteringEnabled: true,
      networkFilteringEnabled: true,
      inStreamAdHandlingEnabled: true,
      youtubeEnabled: true,
      youtubeMusicEnabled: false,
      diagnosticsEnabled: false,
    };

    // All features active on youtube.com
    expect(isFeatureEffective(baseSettings, 'autoResume', 'www.youtube.com')).toBe(true);
    expect(isFeatureEffective(baseSettings, 'adBlocking', 'www.youtube.com')).toBe(true);
    expect(isFeatureEffective(baseSettings, 'cosmeticFiltering', 'www.youtube.com')).toBe(true);
    expect(isFeatureEffective(baseSettings, 'networkFiltering', 'www.youtube.com')).toBe(true);
    expect(isFeatureEffective(baseSettings, 'inStreamAdHandling', 'www.youtube.com')).toBe(true);

    // Disabled when master toggle is off
    expect(isFeatureEffective({ ...baseSettings, enabled: false }, 'autoResume', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, enabled: false }, 'adBlocking', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, enabled: false }, 'cosmeticFiltering', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, enabled: false }, 'networkFiltering', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, enabled: false }, 'inStreamAdHandling', 'www.youtube.com')).toBe(false);

    // Sub-feature toggle off independently
    expect(isFeatureEffective({ ...baseSettings, autoResumeEnabled: false }, 'autoResume', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, autoResumeEnabled: false }, 'adBlocking', 'www.youtube.com')).toBe(true);
    expect(isFeatureEffective({ ...baseSettings, autoResumeEnabled: false }, 'cosmeticFiltering', 'www.youtube.com')).toBe(true);
    expect(isFeatureEffective({ ...baseSettings, autoResumeEnabled: false }, 'networkFiltering', 'www.youtube.com')).toBe(true);
    expect(isFeatureEffective({ ...baseSettings, autoResumeEnabled: false }, 'inStreamAdHandling', 'www.youtube.com')).toBe(true);
    expect(isFeatureEffective({ ...baseSettings, adBlockingEnabled: false }, 'adBlocking', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, adBlockingEnabled: false }, 'cosmeticFiltering', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, adBlockingEnabled: false }, 'networkFiltering', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, adBlockingEnabled: false }, 'inStreamAdHandling', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, cosmeticFilteringEnabled: false }, 'cosmeticFiltering', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, cosmeticFilteringEnabled: false }, 'networkFiltering', 'www.youtube.com')).toBe(true);
    expect(isFeatureEffective({ ...baseSettings, networkFilteringEnabled: false }, 'networkFiltering', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, inStreamAdHandlingEnabled: false }, 'inStreamAdHandling', 'www.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, cosmeticFilteringEnabled: false }, 'autoResume', 'www.youtube.com')).toBe(true);

    // Domain restrictions
    expect(isFeatureEffective(baseSettings, 'autoResume', 'music.youtube.com')).toBe(false);
    expect(isFeatureEffective({ ...baseSettings, youtubeMusicEnabled: true }, 'autoResume', 'music.youtube.com')).toBe(true);
    expect(isFeatureEffective(baseSettings, 'autoResume', 'example.com')).toBe(false);
  });

  it('migrates legacy v1.0.1 settings cleanly while dropping autoClickSkip and preserving autoResumeEnabled', async () => {
    // Case 1: Legacy v1.0.1 with adControlEnabled: false & autoClickSkip: true
    mockStorage['yt_auto_resume_settings'] = {
      enabled: true,
      autoResumeEnabled: true,
      adControlEnabled: false,
      autoClickSkip: true,
      youtubeEnabled: true,
      youtubeMusicEnabled: false,
      diagnosticsEnabled: true,
    };

    const settingsFalse = await getSettings();
    expect(settingsFalse.enabled).toBe(true);
    expect(settingsFalse.autoResumeEnabled).toBe(true);
    expect(settingsFalse.adBlockingEnabled).toBe(false);
    expect(settingsFalse.cosmeticFilteringEnabled).toBe(true);
    expect(settingsFalse.networkFilteringEnabled).toBe(true);
    expect(settingsFalse.inStreamAdHandlingEnabled).toBe(false);
    expect(settingsFalse.diagnosticsEnabled).toBe(true);
    expect(settingsFalse.autoClickSkip).toBeUndefined();
    expect(settingsFalse.adControlEnabled).toBeUndefined();

    // Case 2: Legacy v1.0.1 with adControlEnabled: true & autoResumeEnabled: false
    updateCachedSettings(null);
    mockStorage['yt_auto_resume_settings'] = {
      enabled: true,
      autoResumeEnabled: false,
      adControlEnabled: true,
      autoClickSkip: true,
      youtubeEnabled: true,
      youtubeMusicEnabled: false,
      diagnosticsEnabled: false,
    };

    const settingsTrue = await getSettings();
    expect(settingsTrue.autoResumeEnabled).toBe(false);
    expect(settingsTrue.adBlockingEnabled).toBe(true);
    expect(settingsTrue.autoClickSkip).toBeUndefined();

    // Subsequent saveSettings() persists normalized schema without stale keys
    await saveSettings({ youtubeEnabled: true });
    expect(mockStorage['yt_auto_resume_settings'].autoClickSkip).toBeUndefined();
    expect(mockStorage['yt_auto_resume_settings'].adControlEnabled).toBeUndefined();
    expect(mockStorage['yt_auto_resume_settings'].adBlockingEnabled).toBe(true);
    expect(mockStorage['yt_auto_resume_settings'].autoResumeEnabled).toBe(false);
  });

  it('provides defaults when legacy settings lack adBlockingEnabled and adControlEnabled', async () => {
    mockStorage['yt_auto_resume_settings'] = {
      enabled: true,
      youtubeEnabled: true,
      youtubeMusicEnabled: false,
      diagnosticsEnabled: false,
    };

    const settings = await getSettings();
    expect(settings.enabled).toBe(true);
    expect(settings.autoResumeEnabled).toBe(true);
    expect(settings.adBlockingEnabled).toBe(true);
    expect(settings.cosmeticFilteringEnabled).toBe(true);
    expect(settings.autoClickSkip).toBeUndefined();
  });
});
