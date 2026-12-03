import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  shouldEnableNetworkRuleset,
  syncNetworkRuleset,
  setCompatibilityRollbackState,
} from '../src/background/background.js';
import { syncStaticRulesets, updateDynamicExceptionRules } from '../src/background/dnr-manager.js';
import { validateDnrRuleset } from '../src/core/filter-engine/validator.js';
import { resolveWinningDnrRule, PRIORITY_TIERS } from '../src/core/filter-engine/prioritizer.js';
import { DNR_RULESETS } from '../src/common/constants.js';
import { updateCachedSettings, clearDiagnosticLogs, getDiagnosticLogs } from '../src/common/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const coreRulesPath = path.resolve(__dirname, '../src/rules/core-exclusions.json');
const networkAdsPath = path.resolve(__dirname, '../src/rules/network-ads.json');
const manifestPath = path.resolve(__dirname, '../src/manifest.json');

/**
 * Approximates Chrome DNR `||domain^` and `||domain/path` URL anchor matching cleanly.
 * @param {string} urlFilter
 * @param {string} urlStr
 * @returns {boolean}
 */
function matchesDnrUrlFilter(urlFilter, urlStr) {
  const url = new URL(urlStr);
  const fullHostAndPath = `${url.hostname}${url.pathname}${url.search}`;
  if (urlFilter.startsWith('||')) {
    const clean = urlFilter.slice(2).replace(/\^$/, '');
    const [patternHost, ...patternPathParts] = clean.split('/');
    const hostMatches = url.hostname === patternHost || url.hostname.endsWith(`.${patternHost}`);
    if (!hostMatches) return false;
    if (patternPathParts.length === 0) return true;
    const expectedPathPrefix = '/' + patternPathParts.join('/');
    return `${url.pathname}${url.search}`.startsWith(expectedPathPrefix);
  }
  return fullHostAndPath.includes(urlFilter);
}

function matchesInitiator(condition, initiatorHost) {
  const included = condition.initiatorDomains || [];
  const excluded = condition.excludedInitiatorDomains || [];

  const isIncluded = included.length === 0 || included.some((d) => initiatorHost === d || initiatorHost.endsWith(`.${d}`));
  const isExcluded = excluded.some((d) => initiatorHost === d || initiatorHost.endsWith(`.${d}`));
  return isIncluded && !isExcluded;
}

function findMatchingRules(allRules, urlStr, initiatorHost = 'www.youtube.com') {
  return allRules.filter(
    (r) => matchesDnrUrlFilter(r.condition.urlFilter, urlStr) && matchesInitiator(r.condition, initiatorHost)
  );
}

describe('Phase 3 DNR Rulesets, Priority Protections & dnr-manager.js', () => {
  const coreRules = JSON.parse(fs.readFileSync(coreRulesPath, 'utf8'));
  const networkRules = JSON.parse(fs.readFileSync(networkAdsPath, 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const combinedRules = [...coreRules, ...networkRules];

  describe('Manifest & Compiled Ruleset Validation', () => {
    it('registers core_exclusions (enabled) and network_ads (opt-in) without unrequired scripting/alarms permissions', () => {
      expect(manifest.permissions).toContain('declarativeNetRequest');
      expect(manifest.permissions).not.toContain('scripting');
      expect(manifest.permissions).not.toContain('alarms');
      expect(manifest.background?.service_worker).toBe('background/background.bundle.js');

      const registered = manifest.declarative_net_request?.rule_resources || [];
      const coreRes = registered.find((r) => r.id === DNR_RULESETS.CORE_EXCLUSIONS);
      const netRes = registered.find((r) => r.id === DNR_RULESETS.NETWORK_ADS);

      expect(coreRes).toEqual({
        id: 'core_exclusions',
        enabled: true,
        path: 'rules/core-exclusions.json',
      });
      expect(netRes).toEqual({
        id: 'network_ads',
        enabled: false,
        path: 'rules/network-ads.json',
      });
    });

    it('passes core filter-engine validation and enforces Priority 1000 exclusions vs <=49 ad blocks', () => {
      const coreValidation = validateDnrRuleset(coreRules, { pool: 'static', allowCoreExclusions: true });
      expect(coreValidation.valid).toBe(true);
      expect(coreRules.every((r) => r.priority === PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY && r.action.type === 'allow')).toBe(true);

      const netValidation = validateDnrRuleset(networkRules, { pool: 'static', allowCoreExclusions: false });
      expect(netValidation.valid).toBe(true);
      expect(networkRules.every((r) => r.priority <= PRIORITY_TIERS.SCOPED_BLOCK_MAX && r.action.type === 'block')).toBe(true);
    });

    it('blocks targeted 3P ad networks and safe 1P beacons from www.youtube.com', () => {
      const adUrls = [
        'https://googleads.g.doubleclick.net/pagead/ads?client=ca-pub-test',
        'https://static.doubleclick.net/instream/ad_status.js',
        'https://ad.doubleclick.net/ddm/activity/test',
        'https://stats.g.doubleclick.net/pcs/view',
        'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js',
        'https://tpc.googlesyndication.com/simgad/123',
        'https://adservice.google.com/adsid/integrator.js',
        'https://www.googleadservices.com/pagead/conversion.js',
        'https://s0.2mdn.net/ads/richmedia/studio/creative.js',
        'https://www.youtube.com/pagead/interaction/?ai=abc',
        'https://www.youtube.com/api/stats/ads?adformat=2_2_1',
        'https://www.youtube.com/ptracking?html5=1',
      ];

      for (const url of adUrls) {
        const winner = resolveWinningDnrRule(findMatchingRules(combinedRules, url, 'www.youtube.com'));
        expect(winner).not.toBeNull();
        expect(winner.action.type).toBe('block');
      }
    });

    it('guarantees Priority-1000 allow wins for core YouTube playback, APIs, auth, and leaves watch/assets untouched', () => {
      const protectedCoreUrls = [
        'https://rr1---sn-4g5ednsd.googlevideo.com/videoplayback?expire=1735000000&id=o-test&itag=137',
        'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
        'https://www.youtube.com/youtubei/v1/next?prettyPrint=false',
        'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false',
        'https://www.youtube.com/youtubei/v1/search?prettyPrint=false',
        'https://accounts.google.com/ServiceLogin?service=youtube',
      ];

      for (const url of protectedCoreUrls) {
        const winner = resolveWinningDnrRule(findMatchingRules(combinedRules, url, 'www.youtube.com'));
        expect(winner).not.toBeNull();
        expect(winner.action.type).toBe('allow');
        expect(winner.priority).toBe(PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY);
      }

      const regularContentUrls = [
        'https://www.youtube.com/api/stats/watchtime?ns=yt&docid=abc',
        'https://www.youtube.com/api/stats/playback?ns=yt&docid=abc',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      ];

      for (const url of regularContentUrls) {
        const matches = findMatchingRules(networkRules, url, 'www.youtube.com');
        expect(matches).toHaveLength(0);
      }
    });

    it('respects initiator exclusions for music.youtube.com and non-YouTube origins', () => {
      const adUrl = 'https://googleads.g.doubleclick.net/pagead/ads';
      expect(findMatchingRules(networkRules, adUrl, 'music.youtube.com')).toHaveLength(0);
      expect(findMatchingRules(networkRules, adUrl, 'example.com')).toHaveLength(0);
    });
  });

  describe('dnr-manager.js & background.js - Ruleset Sync & Dynamic Exception Guards', () => {
    let mockStorage = {};
    let mockSessionStorage = {};
    let enabledRulesets = [];
    let dynamicRules = [];

    beforeEach(async () => {
      mockStorage = {};
      mockSessionStorage = {};
      enabledRulesets = [DNR_RULESETS.CORE_EXCLUSIONS];
      dynamicRules = [];
      updateCachedSettings(null);
      await setCompatibilityRollbackState(false);

      globalThis.chrome = {
        runtime: { id: 'mock-sw-id' },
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
          getDynamicRules: vi.fn(async () => [...dynamicRules]),
          updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
            dynamicRules = dynamicRules.filter((r) => !removeRuleIds.includes(r.id));
            dynamicRules.push(...addRules);
          }),
        },
      };
      await clearDiagnosticLogs();
    });

    it('keeps core_exclusions enabled unconditionally while syncing network_ads from settings', async () => {
      // Simulate core_exclusions accidentally disabled -> sync restores it immediately
      enabledRulesets = [];
      let res = await syncStaticRulesets({ settings: null, compatRollback: false });
      expect(res.coreExclusionsEnabled).toBe(true);
      expect(enabledRulesets).toContain(DNR_RULESETS.CORE_EXCLUSIONS);
      expect(enabledRulesets).not.toContain(DNR_RULESETS.NETWORK_ADS);

      // Enable settings -> enables network_ads cleanly + logs sync
      mockStorage.yt_auto_resume_settings = {
        enabled: true,
        autoResumeEnabled: false,
        adBlockingEnabled: true,
        cosmeticFilteringEnabled: true,
        networkFilteringEnabled: true,
        youtubeEnabled: true,
        youtubeMusicEnabled: false,
        diagnosticsEnabled: true,
      };

      expect(shouldEnableNetworkRuleset(mockStorage.yt_auto_resume_settings)).toBe(true);
      res = await syncNetworkRuleset();
      expect(res).toEqual({ enabled: true, updated: true, coreExclusionsEnabled: true });
      expect(enabledRulesets).toEqual([DNR_RULESETS.CORE_EXCLUSIONS, DNR_RULESETS.NETWORK_ADS]);

      const logs = await getDiagnosticLogs();
      expect(logs.some((l) => l.event === 'network_ruleset_synced')).toBe(true);

      // Second no-op sync avoids duplicate IPC calls
      const second = await syncNetworkRuleset();
      expect(second).toEqual({ enabled: true, updated: false, coreExclusionsEnabled: true });
      expect(chrome.declarativeNetRequest.updateEnabledRulesets).toHaveBeenCalledTimes(2);
    });

    it('disables network_ads during compatibility rollback while preserving core_exclusions', async () => {
      mockStorage.yt_auto_resume_settings = {
        enabled: true,
        adBlockingEnabled: true,
        networkFilteringEnabled: true,
        youtubeEnabled: true,
      };
      await syncNetworkRuleset();
      expect(enabledRulesets).toContain(DNR_RULESETS.NETWORK_ADS);

      await setCompatibilityRollbackState(true);
      let res = await syncNetworkRuleset();
      expect(res).toEqual({ enabled: false, updated: true, coreExclusionsEnabled: true });
      expect(enabledRulesets).toEqual([DNR_RULESETS.CORE_EXCLUSIONS]);

      await setCompatibilityRollbackState(false);
      res = await syncNetworkRuleset();
      expect(res).toEqual({ enabled: true, updated: true, coreExclusionsEnabled: true });
      expect(enabledRulesets).toContain(DNR_RULESETS.NETWORK_ADS);
    });

    it('validates dynamic exception rules: accepts safe allow rules and rejects block or priority>=1000 rules', async () => {
      const outcome = await updateDynamicExceptionRules([
        {
          id: 500,
          priority: 150,
          action: { type: 'allow' },
          condition: { urlFilter: '||safe-partner.example.com^', initiatorDomains: ['youtube.com'] },
        },
        {
          id: 501,
          priority: 20,
          action: { type: 'block' },
          condition: { urlFilter: '||googlevideo.com/videoplayback' },
        },
        {
          id: 502,
          priority: 1000,
          action: { type: 'allow' },
          condition: { urlFilter: '||override-core.example.com^' },
        },
      ]);

      expect(outcome.applied).toBe(true);
      expect(outcome.ruleCount).toBe(1);
      expect(outcome.rejected).toHaveLength(2);
      expect(dynamicRules).toHaveLength(1);
      expect(dynamicRules[0].id).toBe(500);
    });
  });
});
