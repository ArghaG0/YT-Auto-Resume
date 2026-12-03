import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { parseFilterLine, parseFilterList } from '../src/core/filter-engine/parser.js';
import { deduplicateNetworkRules, deduplicateCosmeticRules } from '../src/core/filter-engine/deduplicator.js';
import { assignRulePriority, resolveWinningDnrRule, PRIORITY_TIERS } from '../src/core/filter-engine/prioritizer.js';
import { validateDnrRule, validateDnrRuleset, validateCosmeticSelector, DNR_QUOTAS } from '../src/core/filter-engine/validator.js';
import { compileFilterList, getCoreExclusionRules } from '../src/core/filter-engine/compiler.js';
import { compileFilterListFiles } from '../scripts/compile-filters.js';

describe('Phase 2: Core Filtering Engine (Documented Limited MV3 Subset)', () => {
  describe('parser.js - Syntax Subset & Unsupported Syntax Rejection', () => {
    it('parses comments, valid network block/allow rules, modifiers, and plain cosmetic rules', () => {
      expect(parseFilterLine('! comment line').kind).toBe('comment');
      expect(parseFilterLine('[Adblock Plus 2.0]').kind).toBe('comment');

      const netBlock = parseFilterLine('||doubleclick.net^$third-party,script,image,domain=youtube.com|~music.youtube.com');
      expect(netBlock.kind).toBe('network');
      expect(netBlock.action).toBe('block');
      expect(netBlock.urlFilter).toBe('||doubleclick.net^');
      expect(netBlock.domainType).toBe('thirdParty');
      expect(netBlock.resourceTypes).toEqual(['script', 'image']);
      expect(netBlock.initiatorDomains).toEqual(['youtube.com']);
      expect(netBlock.excludedInitiatorDomains).toEqual(['music.youtube.com']);

      const netAllow = parseFilterLine('@@||youtube.com/pagead/safe$first-party,xmlhttprequest');
      expect(netAllow.kind).toBe('network');
      expect(netAllow.action).toBe('allow');
      expect(netAllow.domainType).toBe('firstParty');
      expect(netAllow.resourceTypes).toEqual(['xmlhttprequest']);

      const cosmetic = parseFilterLine('youtube.com##.promo-banner');
      expect(cosmetic.kind).toBe('cosmetic');
      expect(cosmetic.isException).toBe(false);
      expect(cosmetic.domains).toEqual(['youtube.com']);
      expect(cosmetic.selector).toBe('.promo-banner');

      const cosmeticEx = parseFilterLine('youtube.com#@#.promo-banner');
      expect(cosmeticEx.kind).toBe('cosmetic');
      expect(cosmeticEx.isException).toBe(true);
    });

    it('rejects unsupported scriptlets, procedural filters, regex literals, and advanced modifiers cleanly', () => {
      const unsupportedLines = [
        'youtube.com##+js(set-constant, ytInitialPlayerResponse, undefined)',
        'youtube.com#$#div { display: none !important; }',
        'youtube.com##ytd-rich-item-renderer:has-text(Sponsored)',
        'youtube.com##div:upward(2)',
        '||doubleclick.net^$removeparam=utm_source',
        '||youtube.com^$redirect=noopjs',
        '/^https:\\/\\/ad\\.example\\.com\\/.*/',
        '*',
        '||doubleclick.net^$third-party,first-party',
      ];

      for (const line of unsupportedLines) {
        const res = parseFilterLine(line);
        expect(res.kind).toBe('unsupported');
      }
    });
  });

  describe('deduplicator.js - Canonical Deduplication, $badfilter & #@# Exceptions', () => {
    it('deduplicates equivalent network rules and enforces $badfilter cancellation', () => {
      const parsed = parseFilterList([
        '||ads.example.com^$image,script,domain=b.com|a.com',
        '||ads.example.com^$script,image,domain=a.com|b.com',
        '||cancelled.example.com^$script',
        '||cancelled.example.com^$script,badfilter',
      ].join('\n'));

      const result = deduplicateNetworkRules(parsed.networkRules);
      expect(result.duplicateCount).toBe(1);
      expect(result.badfilterCancelledCount).toBe(1);
      expect(result.rules).toHaveLength(1);
      expect(result.rules[0].urlFilter).toBe('||ads.example.com^');
      expect(result.rules[0].initiatorDomains).toEqual(['a.com', 'b.com']);
      expect(result.rules[0].resourceTypes).toEqual(['image', 'script']);
    });

    it('deduplicates cosmetic rules and applies #@# domain and global exceptions', () => {
      const parsed = parseFilterList([
        '##.global-promo',
        '##.global-promo',
        'youtube.com##.yt-only',
        'music.youtube.com#@#.global-promo',
        'youtube.com#@#.yt-only',
      ].join('\n'));

      const result = deduplicateCosmeticRules(parsed.cosmeticRules);
      expect(result.duplicateCount).toBe(1);
      expect(result.exceptedCount).toBe(1);
      expect(result.rules).toHaveLength(1);
      expect(result.rules[0].selector).toBe('.global-promo');
      expect(result.rules[0].excludedDomains).toEqual(['music.youtube.com']);
    });
  });

  describe('prioritizer.js - Bounded Priorities & Chrome DNR Action Precedence', () => {
    it('keeps non-exclusion rules bounded strictly below CORE_EXCLUSION_PRIORITY', () => {
      const genericBlock = assignRulePriority({ action: 'block', urlFilter: '||doubleclick.net^' });
      const scopedBlock = assignRulePriority({ action: 'block', urlFilter: '||youtube.com/pagead/', initiatorDomains: ['youtube.com'] });
      const bundledAllow = assignRulePriority({ action: 'allow', urlFilter: '||safe.example.com^' }, { source: 'bundled' });
      const customAllow = assignRulePriority({ action: 'allow', urlFilter: '||custom.example.com^' }, { source: 'custom' });
      const coreAllow = assignRulePriority({ action: 'allow', isCoreExclusion: true }, { source: 'core' });

      expect(genericBlock).toBeGreaterThanOrEqual(PRIORITY_TIERS.GENERIC_BLOCK_MIN);
      expect(genericBlock).toBeLessThanOrEqual(PRIORITY_TIERS.GENERIC_BLOCK_MAX);
      expect(scopedBlock).toBeGreaterThanOrEqual(PRIORITY_TIERS.SCOPED_BLOCK_MIN);
      expect(scopedBlock).toBeLessThanOrEqual(PRIORITY_TIERS.SCOPED_BLOCK_MAX);
      expect(bundledAllow).toBeGreaterThanOrEqual(PRIORITY_TIERS.BUNDLED_ALLOW_MIN);
      expect(bundledAllow).toBeLessThanOrEqual(PRIORITY_TIERS.BUNDLED_ALLOW_MAX);
      expect(customAllow).toBeGreaterThanOrEqual(PRIORITY_TIERS.DYNAMIC_ALLOW_MIN);
      expect(customAllow).toBeLessThanOrEqual(PRIORITY_TIERS.DYNAMIC_ALLOW_MAX);
      expect(coreAllow).toBe(PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY);
    });

    it('resolves Chrome within-extension precedence: higher priority first, then allow > block > redirect on ties', () => {
      const blockLow = { id: 1, priority: 30, action: { type: 'block' } };
      const allowHigh = { id: 2, priority: 70, action: { type: 'allow' } };
      expect(resolveWinningDnrRule([blockLow, allowHigh])).toBe(allowHigh);

      // Equal priority tie-breaker within same extension: allow > allowAllRequests > block > redirect
      const redirectTie = { id: 3, priority: 40, action: { type: 'redirect' } };
      const blockTie = { id: 4, priority: 40, action: { type: 'block' } };
      const allowAllTie = { id: 5, priority: 40, action: { type: 'allowAllRequests' } };
      const allowTie = { id: 6, priority: 40, action: { type: 'allow' } };

      expect(resolveWinningDnrRule([redirectTie, blockTie])).toBe(blockTie);
      expect(resolveWinningDnrRule([blockTie, allowAllTie])).toBe(allowAllTie);
      expect(resolveWinningDnrRule([blockTie, allowAllTie, allowTie])).toBe(allowTie);
    });
  });

  describe('validator.js - Protected Endpoints, Priority Caps & MV3 Quotas', () => {
    it('rejects non-exclusion block/redirect rules exceeding cap or targeting core YouTube endpoints', () => {
      // Priority cap enforcement (>89 blocked for non-allow rules, >=1000 blocked for custom allow)
      expect(validateDnrRule({
        id: 1,
        priority: 90,
        action: { type: 'block' },
        condition: { urlFilter: '||doubleclick.net^' },
      }).valid).toBe(false);

      expect(validateDnrRule({
        id: 2,
        priority: 1000,
        action: { type: 'allow' },
        condition: { urlFilter: '||example.com^' },
      }).valid).toBe(false);

      // Core YouTube endpoint blocks rejected regardless of low priority
      const forbiddenRules = [
        { id: 3, priority: 10, action: { type: 'block' }, condition: { urlFilter: '||googlevideo.com/videoplayback' } },
        { id: 4, priority: 10, action: { type: 'block' }, condition: { urlFilter: '*googlevideo*' } },
        { id: 5, priority: 10, action: { type: 'block' }, condition: { urlFilter: '||youtube.com/youtubei/v1/player' } },
        { id: 6, priority: 10, action: { type: 'block' }, condition: { urlFilter: '||youtube.com/youtubei/v1/next' } },
        { id: 7, priority: 10, action: { type: 'block' }, condition: { urlFilter: '||youtube.com^' } },
        { id: 8, priority: 10, action: { type: 'block' }, condition: { urlFilter: '||accounts.google.com^' } },
        { id: 9, priority: 10, action: { type: 'block' }, condition: { requestDomains: ['googlevideo.com'] } },
      ];

      for (const rule of forbiddenRules) {
        expect(validateDnrRule(rule).valid).toBe(false);
      }

      // Safe scoped ad endpoint accepted cleanly
      expect(validateDnrRule({
        id: 10,
        priority: 35,
        action: { type: 'block' },
        condition: { urlFilter: '||youtube.com/pagead/', initiatorDomains: ['youtube.com'] },
      }).valid).toBe(true);
    });

    it('rejects lookarounds/backreferences and enforces DNR regex and quota caps', () => {
      expect(validateDnrRule({
        id: 1,
        priority: 10,
        action: { type: 'block' },
        condition: { regexFilter: 'https://ad\\.example\\.com/(?=banner)' },
      }).valid).toBe(false);

      expect(validateDnrRule({
        id: 2,
        priority: 10,
        action: { type: 'block' },
        condition: { regexFilter: 'x'.repeat(2100) },
      }).valid).toBe(false);

      // Quota cap test on session rules (> 5000)
      const excessiveSessionRules = Array.from({ length: DNR_QUOTAS.SESSION_RULES_MAX + 1 }, (_, i) => ({
        id: i + 1,
        priority: 10,
        action: { type: 'block' },
        condition: { urlFilter: `||ad-${i}.example.com^` },
      }));
      const quotaRes = validateDnrRuleset(excessiveSessionRules, { pool: 'session' });
      expect(quotaRes.valid).toBe(false);
      expect(quotaRes.quotaErrors[0]).toContain('session_quota_exceeded');
    });

    it('protects Auto Resume dialogs, player controls, comments, and syntax in cosmetic validator', () => {
      expect(validateCosmeticSelector('.ytd-promo-card').valid).toBe(true);
      expect(validateCosmeticSelector('ytd-popup-container').valid).toBe(false);
      expect(validateCosmeticSelector('#confirm-button').valid).toBe(false);
      expect(validateCosmeticSelector('.ytp-chrome-bottom').valid).toBe(false);
      expect(validateCosmeticSelector('video').valid).toBe(false);
      expect(validateCosmeticSelector('*').valid).toBe(false);
      expect(validateCosmeticSelector('div { display: none }').valid).toBe(false);
    });
  });

  describe('compiler.js & compile-filters.js - End-to-End Compilation', () => {
    it('compiles curated lists with Priority-1000 core exclusions, filtering out unsafe/unsupported rules', () => {
      const sampleList = [
        '! Sample YouTube Filter Subset',
        '||googleads.g.doubleclick.net^$third-party,domain=youtube.com',
        '||youtube.com/pagead/$xmlhttprequest,domain=youtube.com',
        '||googlevideo.com/videoplayback$domain=youtube.com',
        '||youtube.com/youtubei/v1/player$domain=youtube.com',
        'youtube.com##+js(json-prune, playerAds)',
        'youtube.com##.verified-promo-banner',
        'youtube.com##ytd-popup-container',
      ].join('\n');

      const compiled = compileFilterList(sampleList, { includeCoreExclusions: true });

      const coreCount = getCoreExclusionRules().length;
      expect(compiled.coreExclusions).toHaveLength(coreCount);
      expect(compiled.coreExclusions.every((r) => r.priority === 1000 && r.action.type === 'allow')).toBe(true);

      // Unsafe googlevideo + /player rules rejected; 2 safe ad rules + 7 core exclusions emitted
      expect(compiled.stats.rejectedNetworkCount).toBe(2);
      expect(compiled.stats.unsupportedCount).toBe(1);
      expect(compiled.stats.rejectedCosmeticCount).toBe(1);
      expect(compiled.networkRules).toHaveLength(coreCount + 2);
      expect(compiled.cosmeticRules).toHaveLength(1);
      expect(compiled.cosmeticCss).toContain('html.yt-auto-resume-cosmetic-active .verified-promo-banner');
    });

    it('compiles filter list files from disk via scripts/compile-filters.js cleanly', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-filter-compile-'));
      const listPath = path.join(tmpDir, 'test-list.txt');
      fs.writeFileSync(listPath, '||ad.doubleclick.net^$domain=youtube.com\nyoutube.com##.promo-slot\n', 'utf8');

      try {
        const compiled = compileFilterListFiles([listPath]);
        expect(compiled.stats.emittedNetworkRules).toBe(getCoreExclusionRules().length + 1);
        expect(compiled.stats.emittedCosmeticRules).toBe(1);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
