/**
 * Chrome Declarative Net Request (DNR) Manager
 *
 * Reconciles compiled static rulesets (`core_exclusions` + `network_ads`) and
 * manages validated dynamic exception rules (`allow`) while guaranteeing that
 * core YouTube playback, API, and auth exclusions remain active and protected.
 */

import { DNR_RULESETS, DIAGNOSTIC_EVENTS } from '../common/constants.js';
import { logDiagnosticEvent } from '../common/logger.js';
import { validateDnrRuleset } from '../core/filter-engine/validator.js';
import { PRIORITY_TIERS } from '../core/filter-engine/prioritizer.js';

/**
 * Determines whether static ad/tracker network rules should be enabled
 * based strictly on user configuration (independent of Auto Resume).
 * @param {Record<string, any> | null} settings
 * @returns {boolean}
 */
export function shouldEnableNetworkRuleset(settings) {
  return Boolean(
    settings &&
    settings.enabled &&
    settings.adBlockingEnabled &&
    settings.networkFilteringEnabled &&
    settings.youtubeEnabled
  );
}

/**
 * Synchronizes `core_exclusions` (always enabled) and `network_ads` (toggled
 * by settings and Compatibility Manager rollback state).
 * Avoids redundant DNR IPC updates when the active ruleset state already matches.
 * @param {{ settings: Record<string, any> | null, compatRollback?: boolean }} options
 * @returns {Promise<{ enabled: boolean, updated: boolean, coreExclusionsEnabled: boolean }>}
 */
export async function syncStaticRulesets({ settings, compatRollback = false } = {}) {
  if (typeof chrome === 'undefined' || !chrome.declarativeNetRequest?.getEnabledRulesets) {
    return { enabled: false, updated: false, coreExclusionsEnabled: false };
  }

  const desiredNetworkEnabled = shouldEnableNetworkRuleset(settings) && !compatRollback;

  try {
    const enabledRulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
    const activeSet = new Set(Array.isArray(enabledRulesets) ? enabledRulesets : []);

    const hasCore = activeSet.has(DNR_RULESETS.CORE_EXCLUSIONS);
    const hasNetwork = activeSet.has(DNR_RULESETS.NETWORK_ADS);

    const enableRulesetIds = [];
    const disableRulesetIds = [];

    if (!hasCore) {
      enableRulesetIds.push(DNR_RULESETS.CORE_EXCLUSIONS);
    }
    if (desiredNetworkEnabled && !hasNetwork) {
      enableRulesetIds.push(DNR_RULESETS.NETWORK_ADS);
    } else if (!desiredNetworkEnabled && hasNetwork) {
      disableRulesetIds.push(DNR_RULESETS.NETWORK_ADS);
    }

    if (enableRulesetIds.length === 0 && disableRulesetIds.length === 0) {
      return {
        enabled: hasNetwork,
        updated: false,
        coreExclusionsEnabled: hasCore,
      };
    }

    const updatePayload = {};
    if (enableRulesetIds.length > 0) updatePayload.enableRulesetIds = enableRulesetIds;
    if (disableRulesetIds.length > 0) updatePayload.disableRulesetIds = disableRulesetIds;

    await chrome.declarativeNetRequest.updateEnabledRulesets(updatePayload);

    if (desiredNetworkEnabled !== hasNetwork) {
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.NETWORK_RULESET_SYNCED, {
        rulesetId: DNR_RULESETS.NETWORK_ADS,
        enabled: desiredNetworkEnabled,
        compatRollback: Boolean(compatRollback),
      });
    }

    return {
      enabled: desiredNetworkEnabled,
      updated: true,
      coreExclusionsEnabled: true,
    };
  } catch (err) {
    console.error('[YouTube Auto Resume] Failed to sync DNR static rulesets:', err);
    return { enabled: false, updated: false, coreExclusionsEnabled: false };
  }
}

/**
 * Validates and applies bounded dynamic exception (`allow`) rules cleanly.
 * Rejects blocking rules and any rule attempting to reach `CORE_EXCLUSION_PRIORITY`.
 * @param {Array<Record<string, any>>} [candidateRules=[]]
 * @returns {Promise<{ applied: boolean, ruleCount: number, rejected: Array<{ rule: object, reason: string }>, quotaErrors: string[] }>}
 */
export async function updateDynamicExceptionRules(candidateRules = []) {
  if (
    typeof chrome === 'undefined' ||
    !chrome.declarativeNetRequest?.getDynamicRules ||
    !chrome.declarativeNetRequest?.updateDynamicRules
  ) {
    return { applied: false, ruleCount: 0, rejected: [], quotaErrors: ['dnr_dynamic_api_unavailable'] };
  }

  const exceptionOnly = [];
  const rejected = [];

  for (const rule of Array.isArray(candidateRules) ? candidateRules : []) {
    const actionType = rule?.action?.type;
    if (actionType !== 'allow' && actionType !== 'allowAllRequests') {
      rejected.push({ rule, reason: 'only_allow_exceptions_permitted_in_dynamic_pool' });
      continue;
    }
    if ((rule.priority ?? 1) >= PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY) {
      rejected.push({ rule, reason: 'reserved_core_exclusion_priority' });
      continue;
    }
    exceptionOnly.push(rule);
  }

  const validation = validateDnrRuleset(exceptionOnly, { pool: 'dynamic', allowCoreExclusions: false });
  const allRejected = [...rejected, ...validation.rejected];

  if (validation.quotaErrors.length > 0) {
    return {
      applied: false,
      ruleCount: 0,
      rejected: allRejected,
      quotaErrors: validation.quotaErrors,
    };
  }

  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = (Array.isArray(existing) ? existing : []).map((r) => r.id);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules: validation.validRules,
  });

  return {
    applied: true,
    ruleCount: validation.validRules.length,
    rejected: allRejected,
    quotaErrors: [],
  };
}
