/**
 * Validated Tiered Cosmetic Filtering Manager (Phase 4)
 *
 * Replaces monolithic CSS-only hiding with:
 * - Quarantine enforcement for high-risk YouTube slot/wrapper selectors
 * - Domain & selector-level `#@#` exception support
 * - Schema & safety validation via `src/core/filter-engine/`
 * - Zero `chrome.scripting` permission requirement and zero whole-document polling
 */

import { CSS_CLASSES, DIAGNOSTIC_EVENTS } from '../../common/constants.js';
import { isFeatureEffective } from '../../common/storage.js';
import { logDiagnosticEvent } from '../../common/logger.js';
import { parseFilterList } from '../../core/filter-engine/parser.js';
import { deduplicateCosmeticRules } from '../../core/filter-engine/deduplicator.js';
import { validateCosmeticSelector } from '../../core/filter-engine/validator.js';

const DYNAMIC_STYLE_ID = 'yt-auto-resume-cosmetic-style';

/**
 * Selectors explicitly quarantined from active cosmetic rules until isolated
 * live-Chrome testing proves zero anti-adblock enforcement correlation.
 */
export const QUARANTINED_COSMETIC_SELECTORS = Object.freeze([
  '#player-ads',
  '#ad-slot',
  'ytd-ad-slot-renderer',
  '#masthead-ad',
  'ytd-rich-top-banner-renderer',
  'ytd-companion-slot-renderer',
  'ytd-action-companion-ad-renderer',
  '.ytp-ad-overlay-container',
  '.ytp-ad-overlay-image',
  ':has(',
]);

/**
 * Checks whether a selector references a quarantined high-risk slot/wrapper/overlay token.
 * @param {string} selector
 * @returns {boolean}
 */
export function isQuarantinedSelector(selector) {
  if (typeof selector !== 'string') return false;
  const lower = selector.toLowerCase();
  return QUARANTINED_COSMETIC_SELECTORS.some((token) => lower.includes(token));
}

/**
 * Checks if a parsed cosmetic rule or exception applies to a given hostname.
 * @param {{ domains?: string[], excludedDomains?: string[] }} rule
 * @param {string} hostname
 * @returns {boolean}
 */
export function matchesCosmeticHostname(rule, hostname) {
  const host = String(hostname || '').trim().toLowerCase();
  const domains = rule?.domains || [];
  const excludedDomains = rule?.excludedDomains || [];

  const matchesDomain = (target) => host === target || (host && host.endsWith(`.${target}`));
  if (excludedDomains.some(matchesDomain)) {
    return false;
  }
  if (domains.length === 0) {
    return true;
  }
  if (!host) {
    return domains.includes('youtube.com');
  }
  return domains.some(matchesDomain);
}

/**
 * Parses, deduplicates, validates, and filters out quarantined cosmetic rules cleanly.
 * @param {string} listText
 * @param {{ allowQuarantined?: boolean }} [options={}]
 */
export function compileValidatedCosmeticRules(listText, { allowQuarantined = false } = {}) {
  const parsed = parseFilterList(listText);
  const deduped = deduplicateCosmeticRules(parsed.cosmeticRules);

  const activeRules = [];
  const rejected = [];

  for (const rule of deduped.rules) {
    if (!allowQuarantined && isQuarantinedSelector(rule.selector)) {
      rejected.push({ rule, reason: 'quarantined_selector_requires_live_validation' });
      continue;
    }

    const validation = validateCosmeticSelector(rule.selector);
    if (!validation.valid) {
      rejected.push({ rule, reason: validation.reason });
      continue;
    }

    activeRules.push(rule);
  }

  return {
    activeRules,
    exceptions: deduped.exceptions,
    rejected,
    unsupported: parsed.unsupported,
  };
}

export class CosmeticManager {
  /**
   * @param {object} [options]
   * @param {string} [options.customRulesText='']
   * @param {boolean} [options.allowQuarantined=false]
   */
  constructor({ customRulesText = '', allowQuarantined = false } = {}) {
    this.allowQuarantined = Boolean(allowQuarantined);
    this.customRules = [];
    this.exceptions = [];
    this.rejected = [];
    this.setRules(customRulesText);
  }

  /**
   * Updates validated custom plain-CSS rules and `#@#` exceptions cleanly.
   * @param {string} rulesText
   */
  setRules(rulesText) {
    const compiled = compileValidatedCosmeticRules(rulesText, {
      allowQuarantined: this.allowQuarantined,
    });
    this.customRules = compiled.activeRules;
    this.exceptions = compiled.exceptions;
    this.rejected = compiled.rejected;
    return compiled;
  }

  /**
   * Applies `#@#` exceptions matching built-in static selectors on the current document.
   * @param {string} hostname
   */
  applyBuiltInExceptions(hostname) {
    if (typeof document === 'undefined') return;
    const prevExcepted = document.querySelectorAll('[data-ytar-excepted="true"]');
    prevExcepted.forEach((el) => el.removeAttribute('data-ytar-excepted'));

    for (const ex of this.exceptions) {
      if (!matchesCosmeticHostname(ex, hostname)) continue;
      if (!validateCosmeticSelector(ex.selector).valid) continue;
      try {
        const targets = document.querySelectorAll(ex.selector);
        targets.forEach((el) => el.setAttribute('data-ytar-excepted', 'true'));
      } catch {
        // Ignore invalid exception selector
      }
    }
  }

  /**
   * Renders or removes validated custom plain-CSS rules into a single isolated style tag.
   * @param {boolean} shouldEnable
   * @param {string} hostname
   */
  syncDynamicStyle(shouldEnable, hostname) {
    if (typeof document === 'undefined') return;
    const existing = document.getElementById(DYNAMIC_STYLE_ID);

    if (!shouldEnable || this.customRules.length === 0) {
      existing?.remove();
      return;
    }

    const activeSelectors = this.customRules
      .filter((r) => matchesCosmeticHostname(r, hostname))
      .map((r) => `html.${CSS_CLASSES.COSMETIC_ACTIVE} ${r.selector}`);

    if (activeSelectors.length === 0) {
      existing?.remove();
      return;
    }

    const cssText = `${activeSelectors.join(',\n')} {\n  display: none !important;\n}`;
    if (existing) {
      existing.textContent = cssText;
      return;
    }

    const styleEl = document.createElement('style');
    styleEl.id = DYNAMIC_STYLE_ID;
    styleEl.textContent = cssText;
    (document.head || document.documentElement)?.appendChild(styleEl);
  }

  /**
   * Synchronizes cosmetic activation classes, exception attributes, and custom rules.
   * Logs state transitions only when effective activation changes.
   * @param {Record<string, any> | null} settings
   * @param {string} [domain]
   * @returns {Promise<boolean>}
   */
  async sync(settings, domain = typeof window !== 'undefined' ? window.location?.hostname || '' : '') {
    if (typeof document === 'undefined' || !document.documentElement) {
      return false;
    }

    const shouldEnable = isFeatureEffective(settings, 'cosmeticFiltering', domain);
    const root = document.documentElement;
    const wasEnabled = root.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE);

    if (shouldEnable) {
      root.classList.add(CSS_CLASSES.COSMETIC_ACTIVE, CSS_CLASSES.COSMETIC_TIER_PROMOTED);
      this.applyBuiltInExceptions(domain);
      this.syncDynamicStyle(true, domain);
      if (!wasEnabled) {
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.COSMETIC_FILTERING_TOGGLED, { active: true });
      }
    } else {
      this.cleanup();
      if (wasEnabled) {
        await logDiagnosticEvent(DIAGNOSTIC_EVENTS.COSMETIC_FILTERING_TOGGLED, { active: false });
      }
    }

    return shouldEnable;
  }

  /**
   * Removes cosmetic classes, exception markers, and dynamic style nodes cleanly.
   */
  cleanup() {
    if (typeof document === 'undefined' || !document.documentElement) {
      return;
    }
    document.documentElement.classList.remove(
      CSS_CLASSES.COSMETIC_ACTIVE,
      CSS_CLASSES.COSMETIC_TIER_PROMOTED
    );
    document.getElementById(DYNAMIC_STYLE_ID)?.remove();
    document.querySelectorAll('[data-ytar-excepted="true"]').forEach((el) => {
      el.removeAttribute('data-ytar-excepted');
    });
  }
}

const defaultCosmeticManager = new CosmeticManager();

/**
 * Synchronizes cosmetic filtering using the default validated CosmeticManager instance.
 * @param {Record<string, any> | null} settings
 * @param {string} [domain]
 * @returns {Promise<boolean>}
 */
export async function syncCosmeticFiltering(settings, domain) {
  return defaultCosmeticManager.sync(settings, domain);
}

/**
 * Removes cosmetic filtering state cleanly on rollback or extension teardown.
 */
export function cleanupCosmeticFiltering() {
  defaultCosmeticManager.cleanup();
}
