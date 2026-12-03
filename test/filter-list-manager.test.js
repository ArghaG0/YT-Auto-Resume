import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { compileBundledFilterLists } from '../scripts/compile-filters.js';
import {
  DEFAULT_BUNDLED_LISTS,
  normalizeFilterListState,
  isBundledListEnabled,
  validateDeclarativeListUpdate,
  getFilterListState,
  setFilterListEnabled,
} from '../src/background/filter-list-manager.js';
import { syncNetworkRuleset, setCompatibilityRollbackState } from '../src/background/background.js';
import { DNR_RULESETS } from '../src/common/constants.js';
import { updateCachedSettings, clearDiagnosticLogs } from '../src/common/logger.js';

describe('Phase 5: Filter-List Management & Build Compilation', () => {
  let mockStorage = {};
  let mockSessionStorage = {};
  let enabledRulesets = [];

  beforeEach(async () => {
    mockStorage = {};
    mockSessionStorage = {};
    enabledRulesets = [DNR_RULESETS.CORE_EXCLUSIONS];
    updateCachedSettings(null);
    await setCompatibilityRollbackState(false);

    globalThis.chrome = {
      runtime: { id: 'mock-list-mgr-id' },
      storage: {
        local: {
          get: vi.fn(async (keys) => (typeof keys === 'string' ? { [keys]: mockStorage[keys] } : { ...mockStorage })),
          set: vi.fn(async (items) => { Object.assign(mockStorage, items); }),
        },
        session: {
          get: vi.fn(async (keys) => (typeof keys === 'string' ? { [keys]: mockSessionStorage[keys] } : { ...mockSessionStorage })),
          set: vi.fn(async (items) => { Object.assign(mockSessionStorage, items); }),
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      },
      declarativeNetRequest: {
        getEnabledRulesets: vi.fn(async () => [...enabledRulesets]),
        updateEnabledRulesets: vi.fn(async ({ enableRulesetIds = [], disableRulesetIds = [] }) => {
          enabledRulesets = enabledRulesets.filter((id) => !disableRulesetIds.includes(id));
          for (const id of enableRulesetIds) {
            if (!enabledRulesets.includes(id)) enabledRulesets.push(id);
          }
        }),
      },
    };
    await clearDiagnosticLogs();
  });

  describe('Bundled Lists Manifest & Build Compilation', () => {
    it('matches src/lists/manifest.json metadata cleanly and compiles src/rules/* without errors', () => {
      const diskManifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'src/lists/manifest.json'), 'utf8'));
      expect(diskManifest.lists.map((l) => l.id)).toEqual(DEFAULT_BUNDLED_LISTS.map((l) => l.id));

      const compiled = compileBundledFilterLists(process.cwd(), { writeOutputs: false });
      expect(compiled.coreExclusions.length).toBeGreaterThanOrEqual(7);
      expect(compiled.networkRules.length).toBeGreaterThanOrEqual(12);
      expect(compiled.cosmeticRules.length).toBeGreaterThanOrEqual(7);
      expect(compiled.validatedCosmeticCss).toContain('yt-auto-resume-tier-promoted');
    });

    it('rejects bundled compilation if an unsafe or quarantined rule enters a source list', () => {
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ytar-bad-list-'));
      fs.mkdirSync(path.join(tmpRoot, 'src/lists'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, 'src/lists/manifest.json'),
        JSON.stringify({
          schemaVersion: 1,
          lists: [
            { id: 'bad_net', name: 'Bad', version: '1.0.0', kind: 'network', file: 'bad.txt', defaultEnabled: true },
          ],
        }),
        'utf8'
      );
      fs.writeFileSync(path.join(tmpRoot, 'src/lists/bad.txt'), '||googlevideo.com/videoplayback$domain=youtube.com\n', 'utf8');

      try {
        expect(() => compileBundledFilterLists(tmpRoot, { writeOutputs: false })).toThrow(/validation failed/i);
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });
  });

  describe('validateDeclarativeListUpdate() - Security, Syntax & Quota Guards', () => {
    it('accepts valid declarative allowlist & non-quarantined cosmetic payloads', () => {
      const result = validateDeclarativeListUpdate({
        id: 'custom_safe_list',
        version: '1.0.0',
        rulesText: '@@||partner-telemetry.example.com^$domain=youtube.com\nyoutube.com##.verified-promo-banner\n',
      });

      expect(result.valid).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.compiled.networkRules).toHaveLength(1);
      expect(result.compiled.cosmeticRules).toHaveLength(1);
    });

    it('rejects executable code fields, scriptlets, protected endpoint blocks, and quarantined selectors', () => {
      const withRemoteJs = validateDeclarativeListUpdate({
        id: 'bad_js',
        version: '1.0.0',
        js: 'alert(1)',
        rulesText: '',
      });
      expect(withRemoteJs.valid).toBe(false);
      expect(withRemoteJs.errors).toContain('executable_or_remote_code_fields_forbidden');

      const withScriptlet = validateDeclarativeListUpdate({
        id: 'bad_scriptlet',
        version: '1.0.0',
        rulesText: 'youtube.com##+js(json-prune, adPlacements)',
      });
      expect(withScriptlet.valid).toBe(false);
      expect(withScriptlet.errors.some((e) => e.startsWith('unsupported_syntax_count'))).toBe(true);

      const withProtectedEndpoint = validateDeclarativeListUpdate({
        id: 'bad_player_block',
        version: '1.0.0',
        rulesText: '||youtube.com/youtubei/v1/player$domain=youtube.com',
      });
      expect(withProtectedEndpoint.valid).toBe(false);
      expect(withProtectedEndpoint.errors.some((e) => e.startsWith('rejected_network_rules'))).toBe(true);

      const withQuarantinedCss = validateDeclarativeListUpdate({
        id: 'bad_css',
        version: '1.0.0',
        rulesText: 'youtube.com###player-ads',
      });
      expect(withQuarantinedCss.valid).toBe(false);
      expect(withQuarantinedCss.errors.some((e) => e.startsWith('quarantined_cosmetic_selectors'))).toBe(true);
    });
  });

  describe('Per-List Toggle Persistence & Browser Restart Synchronization', () => {
    it('preserves list toggles across normalized schema updates and browser restart DNR syncs', async () => {
      mockStorage.yt_auto_resume_settings = {
        enabled: true,
        autoResumeEnabled: true,
        adBlockingEnabled: true,
        networkFilteringEnabled: true,
        cosmeticFilteringEnabled: true,
        youtubeEnabled: true,
        diagnosticsEnabled: true,
      };

      // Initially enabled -> DNR enables network_ads
      let syncRes = await syncNetworkRuleset();
      expect(syncRes.enabled).toBe(true);
      expect(enabledRulesets).toContain(DNR_RULESETS.NETWORK_ADS);

      // Disable youtube_network list -> persists and disables network_ads
      const disableRes = await setFilterListEnabled('youtube_network', false);
      expect(disableRes.updated).toBe(true);
      expect(disableRes.state.lists.youtube_network.enabled).toBe(false);

      syncRes = await syncNetworkRuleset();
      expect(syncRes.enabled).toBe(false);
      expect(enabledRulesets).toEqual([DNR_RULESETS.CORE_EXCLUSIONS]);

      // Simulate restart (clear in-memory cache/enabled sets) -> stored state stays false!
      updateCachedSettings(null);
      enabledRulesets = [DNR_RULESETS.CORE_EXCLUSIONS];
      const reloadedListState = await getFilterListState();
      expect(isBundledListEnabled(reloadedListState, 'youtube_network')).toBe(false);
      expect(isBundledListEnabled(reloadedListState, 'youtube_cosmetic')).toBe(true);

      const normalizedCheck = normalizeFilterListState(reloadedListState);
      expect(normalizedCheck.lists.youtube_network.enabled).toBe(false);
      expect(normalizedCheck.lists.youtube_network.version).toBe('1.0.0');

      const postRestartSync = await syncNetworkRuleset();
      expect(postRestartSync.enabled).toBe(false);
      expect(enabledRulesets).toEqual([DNR_RULESETS.CORE_EXCLUSIONS]);
    });
  });
});
