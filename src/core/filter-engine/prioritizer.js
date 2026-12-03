/**
 * Chrome DNR Rule Priority Allocator & Conflict Simulator
 *
 * Models Chrome's official two-step within-extension DNR rule precedence:
 * 1. Highest integer `priority` wins (defaults to 1 if omitted).
 * 2. When `priority` ties, action precedence within a single extension is:
 *    allow > allowAllRequests > block > upgradeScheme > redirect > modifyHeaders.
 *
 * Strictly bounds non-exclusion rules below `CORE_EXCLUSION_PRIORITY` so protected
 * core YouTube playback, auth, and navigation allow rules cannot be overridden.
 */

export const PRIORITY_TIERS = Object.freeze({
  GENERIC_BLOCK_MIN: 10,
  GENERIC_BLOCK_MAX: 29,
  SCOPED_BLOCK_MIN: 30,
  SCOPED_BLOCK_MAX: 49,
  BUNDLED_ALLOW_MIN: 70,
  BUNDLED_ALLOW_MAX: 89,
  MAX_NON_EXCLUSION_PRIORITY: 89,
  DYNAMIC_ALLOW_MIN: 100,
  DYNAMIC_ALLOW_MAX: 890,
  CORE_EXCLUSION_PRIORITY: 1000,
});

export const CHROME_DNR_ACTION_PRECEDENCE = Object.freeze({
  allow: 6,
  allowAllRequests: 5,
  block: 4,
  upgradeScheme: 3,
  redirect: 2,
  modifyHeaders: 1,
});

/**
 * Computes a bounded specificity offset [0..19] based on initiator and resource scopes.
 * @param {Record<string, any>} rule
 * @returns {number}
 */
function computeSpecificityOffset(rule) {
  let score = 0;
  if (Array.isArray(rule.initiatorDomains) && rule.initiatorDomains.length > 0) {
    score += Math.min(8, rule.initiatorDomains.length * 2);
  }
  if (Array.isArray(rule.resourceTypes) && rule.resourceTypes.length > 0) {
    score += 4;
  }
  if (rule.domainType) {
    score += 3;
  }
  const url = String(rule.urlFilter || '');
  if (url.includes('/') && url.indexOf('/') > 2) {
    score += 4;
  }
  return Math.min(19, score);
}

/**
 * Assigns a deterministic DNR priority integer bounded cleanly inside safe tiers.
 * @param {Record<string, any>} rule
 * @param {{ source?: 'bundled'|'custom'|'core' }} [options={}]
 * @returns {number}
 */
export function assignRulePriority(rule, { source = 'bundled' } = {}) {
  if (source === 'core' || rule?.isCoreExclusion) {
    return PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY;
  }

  const action = rule?.action?.type || rule?.action || 'block';
  const offset = computeSpecificityOffset(rule);

  if (action === 'allow' || action === 'allowAllRequests') {
    if (source === 'custom') {
      return Math.min(PRIORITY_TIERS.DYNAMIC_ALLOW_MAX, PRIORITY_TIERS.DYNAMIC_ALLOW_MIN + offset * 10);
    }
    return Math.min(PRIORITY_TIERS.BUNDLED_ALLOW_MAX, PRIORITY_TIERS.BUNDLED_ALLOW_MIN + offset);
  }

  const hasInitiators = Array.isArray(rule?.initiatorDomains) && rule.initiatorDomains.length > 0;
  const hasPath = String(rule?.urlFilter || '').replace(/^(\|\|[^/]+)/, '').includes('/');

  if (hasInitiators || hasPath) {
    return Math.min(PRIORITY_TIERS.SCOPED_BLOCK_MAX, PRIORITY_TIERS.SCOPED_BLOCK_MIN + offset);
  }

  return Math.min(PRIORITY_TIERS.GENERIC_BLOCK_MAX, PRIORITY_TIERS.GENERIC_BLOCK_MIN + offset);
}

/**
 * Simulates Chrome's within-extension DNR candidate rule resolution over matching rules.
 * Returns null if `matchingRules` is empty.
 * @param {Array<Record<string, any>>} matchingRules
 * @returns {Record<string, any>|null}
 */
export function resolveWinningDnrRule(matchingRules) {
  if (!Array.isArray(matchingRules) || matchingRules.length === 0) {
    return null;
  }

  let winner = null;
  let winnerPriority = -Infinity;
  let winnerActionRank = -Infinity;

  for (const rule of matchingRules) {
    if (!rule || !rule.action?.type) continue;
    const priority = typeof rule.priority === 'number' ? rule.priority : 1;
    const actionRank = CHROME_DNR_ACTION_PRECEDENCE[rule.action.type] ?? 0;

    if (
      priority > winnerPriority ||
      (priority === winnerPriority && actionRank > winnerActionRank)
    ) {
      winner = rule;
      winnerPriority = priority;
      winnerActionRank = actionRank;
    }
  }

  return winner;
}
