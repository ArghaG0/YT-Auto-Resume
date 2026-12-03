/**
 * Filter Engine Compiler (Limited MV3 Syntax Subset → Validated Chrome DNR + Plain CSS)
 */

import { parseFilterList } from './parser.js';
import { deduplicateNetworkRules, deduplicateCosmeticRules } from './deduplicator.js';
import { assignRulePriority, PRIORITY_TIERS } from './prioritizer.js';
import { validateDnrRule, validateDnrRuleset, validateCosmeticSelector } from './validator.js';

const CORE_YOUTUBE_EXCLUSION_PATTERNS = [
  '||googlevideo.com/videoplayback',
  '||googlevideo.com^',
  '||youtube.com/youtubei/v1/player',
  '||youtube.com/youtubei/v1/next',
  '||youtube.com/youtubei/v1/browse',
  '||youtube.com/youtubei/v1/search',
  '||accounts.google.com^',
];

/**
 * Generates immutable Priority-1000 Chrome DNR `"allow"` protection rules safeguarding
 * video streaming, InnerTube playback/navigation APIs, and authentication.
 * @param {number} [startingId=1]
 * @returns {Array<Record<string, any>>}
 */
export function getCoreExclusionRules(startingId = 1) {
  return CORE_YOUTUBE_EXCLUSION_PATTERNS.map((urlFilter, idx) => ({
    id: startingId + idx,
    priority: PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY,
    action: { type: 'allow' },
    condition: {
      urlFilter,
      initiatorDomains: ['youtube.com'],
    },
  }));
}

/**
 * Converts a deduplicated internal network rule into a Chrome DNR JSON rule object.
 * @param {Record<string, any>} rule
 * @param {number} id
 * @param {{ source?: 'bundled'|'custom'|'core' }} [options={}]
 * @returns {Record<string, any>}
 */
export function toChromeDnrRule(rule, id, { source = 'bundled' } = {}) {
  const priority = assignRulePriority(rule, { source });
  const condition = {
    urlFilter: rule.urlFilter,
  };

  if (Array.isArray(rule.initiatorDomains) && rule.initiatorDomains.length > 0) {
    condition.initiatorDomains = [...rule.initiatorDomains];
  }
  if (Array.isArray(rule.excludedInitiatorDomains) && rule.excludedInitiatorDomains.length > 0) {
    condition.excludedInitiatorDomains = [...rule.excludedInitiatorDomains];
  }
  if (rule.domainType) {
    condition.domainType = rule.domainType;
  }
  if (Array.isArray(rule.resourceTypes) && rule.resourceTypes.length > 0) {
    condition.resourceTypes = [...rule.resourceTypes];
  } else {
    condition.resourceTypes = ['xmlhttprequest', 'sub_frame', 'script', 'image', 'ping', 'other'];
  }

  return {
    id,
    priority,
    action: { type: rule.action === 'allow' ? 'allow' : 'block' },
    condition,
  };
}

/**
 * Compiles a raw filter-list text into validated Chrome DNR rules and plain cosmetic CSS.
 * @param {string} listText
 * @param {{
 *   includeCoreExclusions?: boolean,
 *   startingId?: number,
 *   source?: 'bundled'|'custom',
 *   pool?: 'static'|'dynamic'|'session',
 *   cosmeticRootClass?: string
 * }} [options={}]
 */
export function compileFilterList(
  listText,
  {
    includeCoreExclusions = true,
    startingId = 1,
    source = 'bundled',
    pool = 'static',
    cosmeticRootClass = 'yt-auto-resume-cosmetic-active',
  } = {}
) {
  const parsed = parseFilterList(listText);
  const dedupNetwork = deduplicateNetworkRules(parsed.networkRules);
  const dedupCosmetic = deduplicateCosmeticRules(parsed.cosmeticRules);

  const coreExclusions = includeCoreExclusions ? getCoreExclusionRules(startingId) : [];
  let nextId = startingId + coreExclusions.length;

  const candidateRules = [];
  const rejectedNetwork = [];

  for (const rule of dedupNetwork.rules) {
    const dnrRule = toChromeDnrRule(rule, nextId, { source });
    const singleCheck = validateDnrRule(dnrRule, { allowCoreExclusion: false });
    if (singleCheck.valid) {
      candidateRules.push(dnrRule);
      nextId += 1;
    } else {
      rejectedNetwork.push({ rule, dnrRule, reason: singleCheck.reason });
    }
  }

  const allRules = [...coreExclusions, ...candidateRules];
  const quotaCheck = validateDnrRuleset(allRules, {
    pool,
    allowCoreExclusions: includeCoreExclusions,
  });

  const validCosmeticRules = [];
  const rejectedCosmetic = [];

  for (const cosmetic of dedupCosmetic.rules) {
    const check = validateCosmeticSelector(cosmetic.selector);
    if (check.valid) {
      validCosmeticRules.push(cosmetic);
    } else {
      rejectedCosmetic.push({ rule: cosmetic, reason: check.reason });
    }
  }

  const prefix = cosmeticRootClass ? `html.${cosmeticRootClass} ` : '';
  const cosmeticCss = validCosmeticRules
    .map((r) => `${prefix}${r.selector} {\n  display: none !important;\n}`)
    .join('\n\n');

  return {
    coreExclusions,
    networkRules: quotaCheck.validRules,
    cosmeticRules: validCosmeticRules,
    cosmeticExceptions: dedupCosmetic.exceptions,
    cosmeticCss,
    unsupported: parsed.unsupported,
    rejectedNetwork: [...rejectedNetwork, ...quotaCheck.rejected],
    rejectedCosmetic,
    quotaErrors: quotaCheck.quotaErrors,
    stats: {
      parsedComments: parsed.comments.length,
      parsedNetwork: parsed.networkRules.length,
      parsedCosmetic: parsed.cosmeticRules.length,
      unsupportedCount: parsed.unsupported.length,
      networkDuplicatesRemoved: dedupNetwork.duplicateCount,
      networkBadfilterCancelled: dedupNetwork.badfilterCancelledCount,
      cosmeticDuplicatesRemoved: dedupCosmetic.duplicateCount,
      cosmeticExcepted: dedupCosmetic.exceptedCount,
      emittedCoreExclusions: coreExclusions.length,
      emittedNetworkRules: quotaCheck.validRules.length,
      emittedCosmeticRules: validCosmeticRules.length,
      rejectedNetworkCount: rejectedNetwork.length + quotaCheck.rejected.length,
      rejectedCosmeticCount: rejectedCosmetic.length,
    },
  };
}
