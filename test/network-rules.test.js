import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  shouldEnableNetworkRuleset,
  syncNetworkRuleset,
  setCompatibilityRollbackState,
} from '../src/background/background.js';
import { DNR_RULESETS } from '../src/common/constants.js';
import { updateCachedSettings, clearDiagnosticLogs, getDiagnosticLogs } from '../src/common/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rulesPath = path.resolve(__dirname, '../src/rules/ad-blocking-rules.json');
const manifestPath = path.resolve(__dirname, '../src/manifest.json');

/**
 * Simple DNR `||domain/path` matcher approximating Chromium's urlFilter anchor rules.
 * @param {string} urlFilter
 * @param {string} urlStr
 * @returns {boolean}
 */
function matchesDnrUrlFilter(urlFilter, urlStr) {
  const url = new URL(urlStr);
  const fullHostAndPath = `${url.hostname}${url.pathname}${url.search}`;
  if (urlFilter.startsWith('||')) {
    const pattern = urlFilter.slice(2);
    // Match exact host or subdomain boundary
    const [patternHost, ...patternPathParts] = pattern.split('/');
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

describe('Phase 4 DNR Ruleset & Service Worker Sync', () => {
  const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  describe('ad-blocking-rules.json Schema & Safety Boundaries', () => {
    it('validates manifest DNR permission, static ruleset registration, and service worker path', () => {
      expect(manifest.permissions).toContain('declarativeNetRequest');
      expect(manifest.background?.service_worker).toBe('background/background.bundle.js');

      const registered = manifest.declarative_net_request?.rule_resources || [];
      const adRuleset = registered.find((r) => r.id === DNR_RULESETS.AD_BLOCKING);
      expect(adRuleset).toBeDefined();
      expect(adRuleset.path).toBe('rules/ad-blocking-rules.json');
      expect(adRuleset.enabled).toBe(false); // Opt-in default matches DEFAULT_SETTINGS.enabled = false
    });

    it('uses valid unique integer rule IDs, block actions, and YouTube initiator scoping', () => {
      const ids = new Set();
      expect(Array.isArray(rules)).toBe(true);
      expect(rules.length).toBeGreaterThanOrEqual(5);

      for (const rule of rules) {
        expect(Number.isInteger(rule.id)).toBe(true);
        expect(rule.id).toBeGreaterThan(0);
        expect(ids.has(rule.id)).toBe(false);
        ids.add(rule.id);

        expect(rule.action).toEqual({ type: 'block' });
        expect(rule.condition.initiatorDomains).toEqual(['youtube.com']);
        expect(rule.condition.excludedInitiatorDomains).toContain('music.youtube.com');
        expect(Array.isArray(rule.condition.resourceTypes)).toBe(true);
        expect(rule.condition.resourceTypes.length).toBeGreaterThan(0);
      }
    });

    it('blocks targeted YouTube ad beacons and third-party ad networks initiated from www.youtube.com', () => {
      const adUrls = [
        'https://googleads.g.doubleclick.net/pagead/ads?client=ca-pub-test',
        'https://static.doubleclick.net/instream/ad_status.js',
        'https://ad.doubleclick.net/ddm/activity/test',
        'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js',
        'https://www.youtube.com/pagead/interaction/?ai=abc',
        'https://www.youtube.com/api/stats/ads?adformat=2_2_1',
      ];

      for (const url of adUrls) {
        const matched = rules.some(
          (r) => matchesDnrUrlFilter(r.condition.urlFilter, url) && matchesInitiator(r.condition, 'www.youtube.com')
        );
        expect(matched).toBe(true);
      }
    });

    it('NEVER blocks legitimate googlevideo.com streams, InnerTube player/next APIs, or watch pages', () => {
      const protectedUrls = [
        'https://rr1---sn-4g5ednsd.googlevideo.com/videoplayback?expire=1735000000&id=o-test&itag=137',
        'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
        'https://www.youtube.com/youtubei/v1/next?prettyPrint=false',
        'https://www.youtube.com/api/stats/watchtime?ns=yt&docid=abc',
        'https://www.youtube.com/api/stats/playback?ns=yt&docid=abc',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      ];

      for (const url of protectedUrls) {
        const matched = rules.some(
          (r) => matchesDnrUrlFilter(r.condition.urlFilter, url) && matchesInitiator(r.condition, 'www.youtube.com')
        );
        expect(matched).toBe(false);
      }
    });

    it('respects initiator exclusions for music.youtube.com and non-YouTube origins', () => {
      const adUrl = 'https://googleads.g.doubleclick.net/pagead/ads';
      expect(
        rules.some((r) => matchesDnrUrlFilter(r.condition.urlFilter, adUrl) && matchesInitiator(r.condition, 'music.youtube.com'))
      ).toBe(false);
      expect(
        rules.some((r) => matchesDnrUrlFilter(r.condition.urlFilter, adUrl) && matchesInitiator(r.condition, 'example.com'))
      ).toBe(false);
    });
  });

  describe('background.js - Service Worker Ruleset Synchronization', () => {
    let mockStorage = {};
    let mockSessionStorage = {};
    let enabledRulesets = [];

    beforeEach(async () => {
      mockStorage = {};
      mockSessionStorage = {};
      enabledRulesets = [];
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
        },
      };
      await clearDiagnosticLogs();
    });

    it('computes shouldEnableNetworkRuleset independently of Auto Resume', () => {
      expect(shouldEnableNetworkRuleset({
        enabled: true,
        autoResumeEnabled: false,
        adBlockingEnabled: true,
        networkFilteringEnabled: true,
        youtubeEnabled: true,
      })).toBe(true);

      expect(shouldEnableNetworkRuleset({
        enabled: true,
        autoResumeEnabled: true,
        adBlockingEnabled: true,
        networkFilteringEnabled: false,
        youtubeEnabled: true,
      })).toBe(false);

      expect(shouldEnableNetworkRuleset({
        enabled: false,
        adBlockingEnabled: true,
        networkFilteringEnabled: true,
        youtubeEnabled: true,
      })).toBe(false);
    });

    it('keeps ruleset disabled under default settings and enables it once activated', async () => {
      // Initially storage is empty -> default enabled: false
      let result = await syncNetworkRuleset();
      expect(result.enabled).toBe(false);
      expect(enabledRulesets).toEqual([]);

      // Enable settings -> syncs and enables ruleset + logs event
      mockStorage.yt_auto_resume_settings = {
        enabled: true,
        autoResumeEnabled: true,
        adBlockingEnabled: true,
        cosmeticFilteringEnabled: true,
        networkFilteringEnabled: true,
        youtubeEnabled: true,
        youtubeMusicEnabled: false,
        diagnosticsEnabled: true,
      };

      result = await syncNetworkRuleset();
      expect(result).toEqual({ enabled: true, updated: true });
      expect(enabledRulesets).toEqual([DNR_RULESETS.AD_BLOCKING]);

      const logs = await getDiagnosticLogs();
      expect(logs.some((l) => l.event === 'network_ruleset_synced')).toBe(true);

      // Re-syncing without change avoids redundant updateEnabledRulesets call
      const second = await syncNetworkRuleset();
      expect(second).toEqual({ enabled: true, updated: false });
      expect(chrome.declarativeNetRequest.updateEnabledRulesets).toHaveBeenCalledTimes(1);
    });

    it('pauses ruleset temporarily when compatibility rollback is active and restores when cleared', async () => {
      mockStorage.yt_auto_resume_settings = {
        enabled: true,
        adBlockingEnabled: true,
        networkFilteringEnabled: true,
        youtubeEnabled: true,
      };
      await syncNetworkRuleset();
      expect(enabledRulesets).toEqual([DNR_RULESETS.AD_BLOCKING]);

      // Compatibility Manager trips circuit breaker
      await setCompatibilityRollbackState(true);
      let res = await syncNetworkRuleset();
      expect(res).toEqual({ enabled: false, updated: true });
      expect(enabledRulesets).toEqual([]);

      // Recovery re-enables ruleset cleanly
      await setCompatibilityRollbackState(false);
      res = await syncNetworkRuleset();
      expect(res).toEqual({ enabled: true, updated: true });
      expect(enabledRulesets).toEqual([DNR_RULESETS.AD_BLOCKING]);
    });
  });
});
