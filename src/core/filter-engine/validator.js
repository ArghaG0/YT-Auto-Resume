/**
 * DNR Quota, Priority Cap, RE2 Safety & Protected Endpoint Validator
 *
 * Ensures compiled or custom rules never violate Chromium MV3 quotas, bypass
 * protected priority ceilings, or block core YouTube video/auth/API routes.
 */

import { PRIORITY_TIERS } from './prioritizer.js';

export const DNR_QUOTAS = Object.freeze({
  MAX_STATIC_RULESETS: 100,
  MAX_ENABLED_STATIC_RULESETS: 50,
  STATIC_RULES_MAX: 30000,
  DYNAMIC_SAFE_RULES_MAX: 30000,
  DYNAMIC_UNSAFE_RULES_MAX: 5000,
  SESSION_RULES_MAX: 5000,
  REGEX_RULES_MAX: 1000,
  REGEX_MAX_BYTES: 2048,
});

const SAFE_DYNAMIC_ACTIONS = new Set(['block', 'allow', 'allowAllRequests', 'upgradeScheme']);
const VALID_DNR_ACTIONS = new Set(['block', 'allow', 'allowAllRequests', 'upgradeScheme', 'redirect', 'modifyHeaders']);

const PROTECTED_SUBSTRINGS = [
  'googlevideo',
  'videoplayback',
  '/youtubei/v1/player',
  '/youtubei/v1/next',
  '/youtubei/v1/browse',
  '/youtubei/v1/search',
  'youtubei/',
  'accounts.google.com',
];

const SAFE_YOUTUBE_SUBPATHS = ['/pagead/', '/api/stats/ads', '/ptracking'];

const FORBIDDEN_COSMETIC_TARGETS = [
  'ytd-popup-container',
  'tp-yt-paper-dialog',
  'yt-confirm-dialog-renderer',
  '#confirm-button',
  '#cancel-button',
  '.ytp-chrome-top',
  '.ytp-chrome-bottom',
  '.ytp-ad-player-overlay',
  '.html5-video-player',
  '#movie_player',
  '#comments',
  'ytd-comments',
];

/**
 * Counts UTF-8 byte length cleanly without Node-only globals.
 * @param {string} str
 * @returns {number}
 */
export function getUtf8ByteLength(str) {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Checks whether a blocking/redirect DNR condition risks matching core YouTube video delivery,
 * InnerTube playback/navigation APIs, or account authentication endpoints.
 * @param {Record<string, any>} condition
 * @returns {string|null} Reason string if dangerous, or null if safe
 */
export function findProtectedEndpointConflict(condition) {
  if (!condition || typeof condition !== 'object') {
    return 'missing_condition';
  }

  const requestDomains = Array.isArray(condition.requestDomains)
    ? condition.requestDomains.map((d) => String(d).toLowerCase())
    : [];

  for (const domain of requestDomains) {
    if (domain.includes('googlevideo.com') || domain === 'accounts.google.com') {
      return `protected_request_domain:${domain}`;
    }
    if ((domain === 'youtube.com' || domain.endsWith('.youtube.com')) && !condition.urlFilter && !condition.regexFilter) {
      return `broad_youtube_request_domain:${domain}`;
    }
  }

  const urlFilter = String(condition.urlFilter || '').toLowerCase();
  const regexFilter = String(condition.regexFilter || '').toLowerCase();
  const combined = `${urlFilter} ${regexFilter}`;

  for (const token of PROTECTED_SUBSTRINGS) {
    if (combined.includes(token)) {
      return `protected_endpoint_pattern:${token}`;
    }
  }

  // Reject bare YouTube domain/host blocks that lack an explicit safe ad sub-path
  if (urlFilter.includes('youtube.com')) {
    const hasApprovedAdSubpath = SAFE_YOUTUBE_SUBPATHS.some((sub) => urlFilter.includes(sub));
    if (!hasApprovedAdSubpath) {
      return 'broad_youtube_url_filter_without_safe_subpath';
    }
  }

  return null;
}

/**
 * Validates an individual Chrome DNR JSON rule against schema, priority bounds,
 * RE2 regex rules, and protected YouTube endpoint constraints.
 * @param {Record<string, any>} rule
 * @param {{ allowCoreExclusion?: boolean }} [options={}]
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateDnrRule(rule, { allowCoreExclusion = false } = {}) {
  if (!rule || typeof rule !== 'object') {
    return { valid: false, reason: 'invalid_rule_object' };
  }

  if (!Number.isInteger(rule.id) || rule.id < 1) {
    return { valid: false, reason: 'invalid_rule_id' };
  }

  const actionType = rule.action?.type;
  if (!actionType || !VALID_DNR_ACTIONS.has(actionType)) {
    return { valid: false, reason: `invalid_action_type:${actionType || 'none'}` };
  }

  const priority = rule.priority ?? 1;
  if (!Number.isInteger(priority) || priority < 1) {
    return { valid: false, reason: 'invalid_priority_integer' };
  }

  if (!allowCoreExclusion) {
    if (priority >= PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY) {
      return { valid: false, reason: 'reserved_core_exclusion_priority' };
    }
    if (actionType !== 'allow' && actionType !== 'allowAllRequests' && priority > PRIORITY_TIERS.MAX_NON_EXCLUSION_PRIORITY) {
      return { valid: false, reason: 'priority_exceeds_non_exclusion_cap' };
    }
  }

  const condition = rule.condition;
  if (!condition || typeof condition !== 'object') {
    return { valid: false, reason: 'missing_condition' };
  }

  if (!condition.urlFilter && !condition.regexFilter && (!Array.isArray(condition.requestDomains) || condition.requestDomains.length === 0)) {
    return { valid: false, reason: 'unbounded_condition_without_url_or_domain' };
  }

  if (condition.urlFilter && condition.regexFilter) {
    return { valid: false, reason: 'mutually_exclusive_urlFilter_and_regexFilter' };
  }

  // Protected endpoint safety checks on non-exclusion rules
  if (!allowCoreExclusion && actionType !== 'allow' && actionType !== 'allowAllRequests') {
    const conflict = findProtectedEndpointConflict(condition);
    if (conflict) {
      return { valid: false, reason: conflict };
    }
  }

  // RE2 regex size and unsupported construct guards
  if (typeof condition.regexFilter === 'string') {
    if (getUtf8ByteLength(condition.regexFilter) >= DNR_QUOTAS.REGEX_MAX_BYTES) {
      return { valid: false, reason: 'regex_exceeds_2kb_limit' };
    }
    if (/\(\?[=!<]|\\[1-9]/.test(condition.regexFilter)) {
      return { valid: false, reason: 'unsupported_re2_lookaround_or_backreference' };
    }
    try {
      new RegExp(condition.regexFilter);
    } catch {
      return { valid: false, reason: 'invalid_regex_syntax' };
    }
  }

  return { valid: true };
}

/**
 * Validates an entire Chrome DNR ruleset array for ID uniqueness, individual rule safety,
 * and Chromium MV3 static/dynamic/session/regex quotas.
 * @param {Array<Record<string, any>>} rules
 * @param {{ pool?: 'static'|'dynamic'|'session', allowCoreExclusions?: boolean }} [options={}]
 * @returns {{ valid: boolean, validRules: object[], rejected: Array<{ rule: object, reason: string }>, quotaErrors: string[] }}
 */
export function validateDnrRuleset(rules, { pool = 'static', allowCoreExclusions = false } = {}) {
  const validRules = [];
  const rejected = [];
  const quotaErrors = [];
  const seenIds = new Set();

  if (!Array.isArray(rules)) {
    return { valid: false, validRules: [], rejected: [], quotaErrors: ['rules_not_an_array'] };
  }

  let regexCount = 0;
  let unsafeDynamicCount = 0;

  for (const rule of rules) {
    if (seenIds.has(rule?.id)) {
      rejected.push({ rule, reason: `duplicate_rule_id:${rule.id}` });
      continue;
    }

    const isCoreTagged = Boolean(allowCoreExclusions && rule?.priority === PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY && rule?.action?.type === 'allow');
    const result = validateDnrRule(rule, { allowCoreExclusion: isCoreTagged });
    if (!result.valid) {
      rejected.push({ rule, reason: result.reason });
      continue;
    }

    seenIds.add(rule.id);
    if (rule.condition?.regexFilter) {
      regexCount += 1;
    }
    if (pool === 'dynamic' && !SAFE_DYNAMIC_ACTIONS.has(rule.action.type)) {
      unsafeDynamicCount += 1;
    }

    validRules.push(rule);
  }

  if (pool === 'static' && validRules.length > DNR_QUOTAS.STATIC_RULES_MAX) {
    quotaErrors.push(`static_quota_exceeded:${validRules.length}/${DNR_QUOTAS.STATIC_RULES_MAX}`);
  }
  if (pool === 'dynamic') {
    if (validRules.length > DNR_QUOTAS.DYNAMIC_SAFE_RULES_MAX) {
      quotaErrors.push(`dynamic_safe_quota_exceeded:${validRules.length}/${DNR_QUOTAS.DYNAMIC_SAFE_RULES_MAX}`);
    }
    if (unsafeDynamicCount > DNR_QUOTAS.DYNAMIC_UNSAFE_RULES_MAX) {
      quotaErrors.push(`dynamic_unsafe_quota_exceeded:${unsafeDynamicCount}/${DNR_QUOTAS.DYNAMIC_UNSAFE_RULES_MAX}`);
    }
  }
  if (pool === 'session' && validRules.length > DNR_QUOTAS.SESSION_RULES_MAX) {
    quotaErrors.push(`session_quota_exceeded:${validRules.length}/${DNR_QUOTAS.SESSION_RULES_MAX}`);
  }
  if (regexCount > DNR_QUOTAS.REGEX_RULES_MAX) {
    quotaErrors.push(`regex_quota_exceeded:${regexCount}/${DNR_QUOTAS.REGEX_RULES_MAX}`);
  }

  return {
    valid: rejected.length === 0 && quotaErrors.length === 0,
    validRules,
    rejected,
    quotaErrors,
  };
}

/**
 * Validates a plain CSS selector string against syntax validity and Auto Resume / player protections.
 * @param {string} selector
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateCosmeticSelector(selector) {
  if (typeof selector !== 'string' || !selector.trim()) {
    return { valid: false, reason: 'empty_selector' };
  }

  const trimmed = selector.trim();

  // Reject CSS injection / script-smuggling characters or declarations
  if (/[{};<>]|javascript:/i.test(trimmed)) {
    return { valid: false, reason: 'unsafe_css_characters' };
  }

  // Reject bare universal selectors or body/html hiding
  const lower = trimmed.toLowerCase();
  if (lower === '*' || lower === 'html' || lower === 'body' || lower === 'div' || lower === 'span') {
    return { valid: false, reason: 'overly_broad_selector' };
  }

  for (const protectedTarget of FORBIDDEN_COSMETIC_TARGETS) {
    if (lower.includes(protectedTarget)) {
      return { valid: false, reason: `protected_ui_target:${protectedTarget}` };
    }
  }

  // Reject standalone `video` element selectors (would hide main playback element)
  if (/(?:^|[\s>+~,])video(?:$|[\s.#[:>+~,])/i.test(lower)) {
    return { valid: false, reason: 'protected_ui_target:video' };
  }

  if (typeof document !== 'undefined' && typeof document.createDocumentFragment === 'function') {
    try {
      const frag = document.createDocumentFragment();
      frag.querySelector(trimmed);
    } catch {
      return { valid: false, reason: 'invalid_css_selector_syntax' };
    }
  }

  return { valid: true };
}
