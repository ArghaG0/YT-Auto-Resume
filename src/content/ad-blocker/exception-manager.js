/**
 * Site Allowlist, Per-Feature Exemption & Custom Exception Engine (Phase 6)
 *
 * Manages bounded site-level allowlists, per-feature suppression flags
 * (`cosmetic` vs `network`), and strictly validated custom `@@` / `#@#` exceptions.
 * Never affects Auto Resume (`src/content/auto-resume/*`).
 */

import { STORAGE_KEYS, DIAGNOSTIC_EVENTS } from '../../common/constants.js';
import { isExtensionContextValid } from '../../common/storage.js';
import { logDiagnosticEvent } from '../../common/logger.js';
import { parseFilterList } from '../../core/filter-engine/parser.js';
import { toChromeDnrRule } from '../../core/filter-engine/compiler.js';
import { validateDnrRule, validateCosmeticSelector } from '../../core/filter-engine/validator.js';

/**
 * Normalizes stored exception configuration into a predictable structure.
 * @param {Record<string, any> | null} [raw]
 * @returns {{ allowlistedSites: string[], disabledFeaturesBySite: Record<string, { cosmetic?: boolean, network?: boolean }>, customExceptionRules: string[] }}
 */
export function normalizeExceptionsConfig(raw) {
  const allowlistedSites = Array.isArray(raw?.allowlistedSites)
    ? Array.from(new Set(raw.allowlistedSites.map((s) => String(s).trim().toLowerCase()).filter(Boolean)))
    : [];

  const disabledFeaturesBySite = {};
  if (raw?.disabledFeaturesBySite && typeof raw.disabledFeaturesBySite === 'object') {
    for (const [site, flags] of Object.entries(raw.disabledFeaturesBySite)) {
      const cleanSite = String(site).trim().toLowerCase();
      if (!cleanSite || !flags || typeof flags !== 'object') continue;
      disabledFeaturesBySite[cleanSite] = {
        cosmetic: Boolean(flags.cosmetic),
        network: Boolean(flags.network),
      };
    }
  }

  const customExceptionRules = Array.isArray(raw?.customExceptionRules)
    ? Array.from(new Set(raw.customExceptionRules.map((r) => String(r).trim()).filter(Boolean)))
    : [];

  return {
    allowlistedSites,
    disabledFeaturesBySite,
    customExceptionRules,
  };
}

/**
 * Validates a single custom exception rule string (permits ONLY `@@...` network allows
 * or `#@#...` cosmetic exceptions; strictly rejects `block`, `+js`, and priority bypasses).
 * @param {string} ruleText
 * @returns {{ valid: boolean, kind?: 'network'|'cosmetic', parsed?: object, reason?: string }}
 */
export function validateExceptionRuleText(ruleText) {
  if (typeof ruleText !== 'string' || !ruleText.trim()) {
    return { valid: false, reason: 'empty_exception_rule' };
  }

  const parsed = parseFilterList(ruleText.trim());
  if (parsed.unsupported.length > 0) {
    return { valid: false, reason: parsed.unsupported[0].reason || 'unsupported_syntax' };
  }

  if (parsed.networkRules.length === 1 && parsed.cosmeticRules.length === 0) {
    const rule = parsed.networkRules[0];
    if (rule.action !== 'allow') {
      return { valid: false, reason: 'only_allow_network_exceptions_permitted' };
    }
    const dnrRule = toChromeDnrRule(rule, 500, { source: 'custom' });
    const check = validateDnrRule(dnrRule, { allowCoreExclusion: false });
    if (!check.valid) {
      return { valid: false, reason: check.reason };
    }
    return { valid: true, kind: 'network', parsed: rule };
  }

  if (parsed.cosmeticRules.length === 1 && parsed.networkRules.length === 0) {
    const rule = parsed.cosmeticRules[0];
    if (!rule.isException) {
      return { valid: false, reason: 'only_cosmetic_exceptions_permitted' };
    }
    const check = validateCosmeticSelector(rule.selector);
    if (!check.valid) {
      return { valid: false, reason: check.reason };
    }
    return { valid: true, kind: 'cosmetic', parsed: rule };
  }

  return { valid: false, reason: 'expected_single_exception_rule' };
}

/**
 * Checks whether a domain/hostname has a specific ad-blocking feature suppressed
 * by either full-site allowlisting or per-feature exemption.
 * @param {ReturnType<typeof normalizeExceptionsConfig> | null} config
 * @param {string} hostname
 * @param {'cosmetic'|'network'} feature
 * @returns {boolean}
 */
export function isFeatureSuppressedByException(config, hostname, feature) {
  if (!config || !hostname) return false;
  const host = String(hostname).trim().toLowerCase();

  const matchesSite = (entry) => host === entry || host.endsWith(`.${entry}`);
  if (config.allowlistedSites.some(matchesSite)) {
    return true;
  }

  for (const [site, flags] of Object.entries(config.disabledFeaturesBySite || {})) {
    if (matchesSite(site) && flags?.[feature]) {
      return true;
    }
  }

  return false;
}

/**
 * Compiles valid custom `@@` network exception rules into Chrome DNR JSON rules.
 * @param {ReturnType<typeof normalizeExceptionsConfig>} config
 * @param {number} [startingId=500]
 * @returns {Array<Record<string, any>>}
 */
export function compileCustomNetworkExceptions(config, startingId = 500) {
  const normalized = normalizeExceptionsConfig(config);
  const rules = [];
  let nextId = startingId;

  for (const text of normalized.customExceptionRules) {
    const res = validateExceptionRuleText(text);
    if (res.valid && res.kind === 'network') {
      rules.push(toChromeDnrRule(res.parsed, nextId, { source: 'custom' }));
      nextId += 1;
    }
  }

  return rules;
}

/**
 * Extracts validated custom `#@#` cosmetic exception lines for `CosmeticManager`.
 * @param {ReturnType<typeof normalizeExceptionsConfig>} config
 * @returns {string}
 */
export function extractCustomCosmeticExceptionsText(config) {
  const normalized = normalizeExceptionsConfig(config);
  const lines = [];

  for (const text of normalized.customExceptionRules) {
    const res = validateExceptionRuleText(text);
    if (res.valid && res.kind === 'cosmetic') {
      lines.push(text.trim());
    }
  }

  return lines.join('\n');
}

/**
 * Loads exception config from `chrome.storage.local`.
 * @returns {Promise<ReturnType<typeof normalizeExceptionsConfig>>}
 */
export async function getExceptionsConfig() {
  try {
    if (!isExtensionContextValid() || !chrome.storage?.local) {
      return normalizeExceptionsConfig(null);
    }
    const res = await chrome.storage.local.get(STORAGE_KEYS.EXCEPTIONS);
    return normalizeExceptionsConfig(res?.[STORAGE_KEYS.EXCEPTIONS] || null);
  } catch {
    return normalizeExceptionsConfig(null);
  }
}

/**
 * Saves exception config to `chrome.storage.local`.
 * @param {Record<string, any>} config
 * @returns {Promise<boolean>}
 */
export async function saveExceptionsConfig(config) {
  try {
    if (!isExtensionContextValid() || !chrome.storage?.local) {
      return false;
    }
    const normalized = normalizeExceptionsConfig(config);
    await chrome.storage.local.set({ [STORAGE_KEYS.EXCEPTIONS]: normalized });
    return true;
  } catch {
    return false;
  }
}

/**
 * Adds or removes a hostname from the site allowlist.
 * @param {string} hostname
 * @param {boolean} allowlisted
 */
export async function setSiteAllowlisted(hostname, allowlisted) {
  const cleanHost = String(hostname || '').trim().toLowerCase();
  if (!cleanHost) return { updated: false, config: await getExceptionsConfig() };

  const current = await getExceptionsConfig();
  const nextSites = allowlisted
    ? Array.from(new Set([...current.allowlistedSites, cleanHost]))
    : current.allowlistedSites.filter((s) => s !== cleanHost);

  const nextConfig = { ...current, allowlistedSites: nextSites };
  const updated = await saveExceptionsConfig(nextConfig);
  if (updated) {
    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_EXCEPTION_UPDATED, {
      action: allowlisted ? 'site_allowlisted' : 'site_unallowlisted',
      hostname: cleanHost,
    });
  }
  return { updated, config: normalizeExceptionsConfig(nextConfig) };
}

/**
 * Sets a per-feature suppression flag (`cosmetic` or `network`) for a specific hostname.
 * @param {string} hostname
 * @param {'cosmetic'|'network'} feature
 * @param {boolean} disabled
 */
export async function setFeatureExceptionForSite(hostname, feature, disabled) {
  const cleanHost = String(hostname || '').trim().toLowerCase();
  if (!cleanHost || (feature !== 'cosmetic' && feature !== 'network')) {
    return { updated: false, config: await getExceptionsConfig() };
  }

  const current = await getExceptionsConfig();
  const prevFlags = current.disabledFeaturesBySite[cleanHost] || {};
  const nextConfig = {
    ...current,
    disabledFeaturesBySite: {
      ...current.disabledFeaturesBySite,
      [cleanHost]: {
        ...prevFlags,
        [feature]: Boolean(disabled),
      },
    },
  };

  const updated = await saveExceptionsConfig(nextConfig);
  if (updated) {
    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_EXCEPTION_UPDATED, {
      action: 'feature_exception_set',
      hostname: cleanHost,
      feature,
      disabled: Boolean(disabled),
    });
  }
  return { updated, config: normalizeExceptionsConfig(nextConfig) };
}

/**
 * Validates and appends a custom exception rule (`@@...` or `#@#...`).
 * @param {string} ruleText
 */
export async function addCustomExceptionRule(ruleText) {
  const validation = validateExceptionRuleText(ruleText);
  if (!validation.valid) {
    return { added: false, reason: validation.reason };
  }

  const current = await getExceptionsConfig();
  const trimmed = ruleText.trim();
  const nextConfig = {
    ...current,
    customExceptionRules: Array.from(new Set([...current.customExceptionRules, trimmed])),
  };
  const saved = await saveExceptionsConfig(nextConfig);
  if (saved) {
    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_EXCEPTION_UPDATED, {
      action: 'custom_exception_added',
      kind: validation.kind,
    });
  }
  return { added: saved, kind: validation.kind, config: normalizeExceptionsConfig(nextConfig) };
}
