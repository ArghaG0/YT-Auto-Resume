/**
 * Filter List Registry, Schema-Validated Updates & Persistence Manager (Phase 5)
 *
 * Manages bundled filter-list metadata and per-list activation state cleanly across
 * browser restarts and extension upgrades. Rejects unsafe/oversized/malformed rules
 * and strictly prohibits remote executable code.
 */

import { STORAGE_KEYS, DIAGNOSTIC_EVENTS } from '../common/constants.js';
import { isExtensionContextValid } from '../common/storage.js';
import { logDiagnosticEvent } from '../common/logger.js';
import { compileFilterList } from '../core/filter-engine/compiler.js';
import { PRIORITY_TIERS } from '../core/filter-engine/prioritizer.js';
import { isQuarantinedSelector } from '../content/ad-blocker/cosmetic-manager.js';

const MAX_LIST_TEXT_BYTES = 65536;

export const DEFAULT_BUNDLED_LISTS = Object.freeze([
  {
    id: 'youtube_network',
    name: 'YouTube & Ad Beacon Network Rules',
    version: '1.0.0',
    kind: 'network',
    rulesetId: 'network_ads',
    defaultEnabled: true,
  },
  {
    id: 'youtube_cosmetic',
    name: 'YouTube Validated Promoted Card Hiding',
    version: '1.0.0',
    kind: 'cosmetic',
    rulesetId: null,
    defaultEnabled: true,
  },
]);

/**
 * Normalizes stored filter-list state while preserving user toggles across version updates.
 * @param {Record<string, any> | null} [raw]
 * @returns {{ schemaVersion: number, lists: Record<string, { id: string, name: string, version: string, kind: string, rulesetId: string|null, enabled: boolean }>, customExceptionsText: string }}
 */
export function normalizeFilterListState(raw) {
  const rawLists = raw && typeof raw.lists === 'object' && raw.lists !== null ? raw.lists : {};
  const lists = {};

  for (const meta of DEFAULT_BUNDLED_LISTS) {
    const storedEntry = rawLists[meta.id];
    lists[meta.id] = {
      id: meta.id,
      name: meta.name,
      version: meta.version,
      kind: meta.kind,
      rulesetId: meta.rulesetId,
      enabled: typeof storedEntry?.enabled === 'boolean' ? storedEntry.enabled : meta.defaultEnabled,
    };
  }

  return {
    schemaVersion: 1,
    lists,
    customExceptionsText: typeof raw?.customExceptionsText === 'string' ? raw.customExceptionsText : '',
  };
}

/**
 * Checks whether a bundled list ID is currently enabled in a normalized state object.
 * Defaults cleanly to true if list state is unavailable.
 * @param {Record<string, any> | null} listState
 * @param {string} listId
 * @returns {boolean}
 */
export function isBundledListEnabled(listState, listId) {
  const entry = listState?.lists?.[listId];
  if (typeof entry?.enabled === 'boolean') {
    return entry.enabled;
  }
  const meta = DEFAULT_BUNDLED_LISTS.find((l) => l.id === listId);
  return meta ? meta.defaultEnabled : false;
}

/**
 * Validates a strictly declarative filter-list / custom-exception payload before storage
 * or DNR compilation. Rejects code fields, scriptlets, priority bypasses, quarantined
 * cosmetic selectors, and protected YouTube endpoint conflicts.
 * @param {Record<string, any>} payload
 */
export function validateDeclarativeListUpdate(payload) {
  const errors = [];

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['invalid_payload_object'] };
  }

  if (typeof payload.id !== 'string' || !/^[a-z0-9_-]{2,48}$/i.test(payload.id)) {
    errors.push('invalid_list_id');
  }

  if (typeof payload.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(payload.version)) {
    errors.push('invalid_semver_version');
  }

  // Strictly forbid remote executable code fields
  if ('script' in payload || 'code' in payload || 'js' in payload || 'url' in payload) {
    errors.push('executable_or_remote_code_fields_forbidden');
  }

  if (typeof payload.rulesText !== 'string') {
    errors.push('missing_rules_text');
    return { valid: false, errors };
  }

  if (payload.rulesText.length > MAX_LIST_TEXT_BYTES) {
    errors.push(`rules_text_exceeds_${MAX_LIST_TEXT_BYTES}_bytes`);
    return { valid: false, errors };
  }

  const compiled = compileFilterList(payload.rulesText, {
    includeCoreExclusions: false,
    startingId: 100,
    source: 'custom',
    pool: 'dynamic',
  });

  if (compiled.unsupported.length > 0) {
    errors.push(`unsupported_syntax_count:${compiled.unsupported.length}`);
  }
  if (compiled.rejectedNetwork.length > 0) {
    errors.push(`rejected_network_rules:${compiled.rejectedNetwork.length}`);
  }
  if (compiled.rejectedCosmetic.length > 0) {
    errors.push(`rejected_cosmetic_rules:${compiled.rejectedCosmetic.length}`);
  }
  if (compiled.quotaErrors.length > 0) {
    errors.push(...compiled.quotaErrors);
  }

  const quarantinedHits = compiled.cosmeticRules.filter((r) => isQuarantinedSelector(r.selector));
  if (quarantinedHits.length > 0) {
    errors.push(`quarantined_cosmetic_selectors:${quarantinedHits.length}`);
  }

  const priorityBypass = compiled.networkRules.some((r) => (r.priority ?? 1) >= PRIORITY_TIERS.CORE_EXCLUSION_PRIORITY);
  if (priorityBypass) {
    errors.push('reserved_core_exclusion_priority');
  }

  return {
    valid: errors.length === 0,
    errors,
    compiled: errors.length === 0 ? compiled : undefined,
  };
}

/**
 * Loads normalized filter-list activation state from `chrome.storage.local`.
 * @returns {Promise<ReturnType<typeof normalizeFilterListState>>}
 */
export async function getFilterListState() {
  try {
    if (!isExtensionContextValid() || !chrome.storage?.local) {
      return normalizeFilterListState(null);
    }

    const res = await chrome.storage.local.get(STORAGE_KEYS.FILTER_LIST_STATE);
    return normalizeFilterListState(res?.[STORAGE_KEYS.FILTER_LIST_STATE] || null);
  } catch {
    return normalizeFilterListState(null);
  }
}

/**
 * Persists normalized filter-list state into `chrome.storage.local`.
 * @param {Record<string, any>} nextState
 * @returns {Promise<boolean>}
 */
export async function saveFilterListState(nextState) {
  try {
    if (!isExtensionContextValid() || !chrome.storage?.local) {
      return false;
    }

    const normalized = normalizeFilterListState(nextState);
    await chrome.storage.local.set({ [STORAGE_KEYS.FILTER_LIST_STATE]: normalized });
    return true;
  } catch {
    return false;
  }
}

/**
 * Enables or disables a specific bundled filter list by ID safely.
 * @param {string} listId
 * @param {boolean} enabled
 * @returns {Promise<{ updated: boolean, state: ReturnType<typeof normalizeFilterListState> }>}
 */
export async function setFilterListEnabled(listId, enabled) {
  const current = await getFilterListState();
  if (!current.lists[listId]) {
    return { updated: false, state: current };
  }

  const nextState = {
    ...current,
    lists: {
      ...current.lists,
      [listId]: {
        ...current.lists[listId],
        enabled: Boolean(enabled),
      },
    },
  };

  const saved = await saveFilterListState(nextState);
  if (saved) {
    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.FILTER_LIST_UPDATED, {
      listId,
      enabled: Boolean(enabled),
      version: nextState.lists[listId].version,
    });
  }

  return { updated: saved, state: normalizeFilterListState(nextState) };
}
