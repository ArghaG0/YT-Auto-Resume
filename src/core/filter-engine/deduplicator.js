/**
 * Filter Rule Normalizer, `$badfilter` Resolver & Deduplicator
 */

/**
 * Returns sorted deduplicated lowercase domain array.
 * @param {string[]} [list]
 * @returns {string[]}
 */
function normalizeSortedList(list) {
  if (!Array.isArray(list) || list.length === 0) return [];
  return Array.from(new Set(list.map((d) => String(d).trim().toLowerCase()).filter(Boolean))).sort();
}

/**
 * Produces canonical key for matching duplicate network rules or `$badfilter` cancellations.
 * Intentionally excludes `isBadfilter` so a `$badfilter` directive cancels its target base rule.
 * @param {Record<string, any>} rule
 * @returns {string}
 */
export function getNetworkRuleCanonicalKey(rule) {
  const action = rule.action === 'allow' ? 'allow' : 'block';
  const urlFilter = String(rule.urlFilter || '').trim().toLowerCase();
  const domainType = rule.domainType || '';
  const initiators = normalizeSortedList(rule.initiatorDomains).join('|');
  const excludedInitiators = normalizeSortedList(rule.excludedInitiatorDomains).join('|');
  const resourceTypes = normalizeSortedList(rule.resourceTypes).join(',');

  return `${action}::${urlFilter}::${domainType}::${initiators}::${excludedInitiators}::${resourceTypes}`;
}

/**
 * Canonicalizes and deduplicates parsed network rules while applying `$badfilter` cancellations.
 * @param {Array<Record<string, any>>} rules
 * @returns {{ rules: Array<Record<string, any>>, duplicateCount: number, badfilterCancelledCount: number }}
 */
export function deduplicateNetworkRules(rules) {
  if (!Array.isArray(rules) || rules.length === 0) {
    return { rules: [], duplicateCount: 0, badfilterCancelledCount: 0 };
  }

  const badfilterKeys = new Set();
  for (const rule of rules) {
    if (rule?.isBadfilter) {
      badfilterKeys.add(getNetworkRuleCanonicalKey(rule));
    }
  }

  const seen = new Set();
  const deduped = [];
  let duplicateCount = 0;
  let badfilterCancelledCount = 0;

  for (const rule of rules) {
    if (!rule || rule.kind !== 'network') continue;
    if (rule.isBadfilter) continue;

    const key = getNetworkRuleCanonicalKey(rule);
    if (badfilterKeys.has(key)) {
      badfilterCancelledCount += 1;
      continue;
    }

    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);

    deduped.push({
      ...rule,
      urlFilter: String(rule.urlFilter).trim(),
      initiatorDomains: normalizeSortedList(rule.initiatorDomains),
      excludedInitiatorDomains: normalizeSortedList(rule.excludedInitiatorDomains),
      resourceTypes: normalizeSortedList(rule.resourceTypes),
    });
  }

  return { rules: deduped, duplicateCount, badfilterCancelledCount };
}

/**
 * Deduplicates parsed cosmetic rules and removes rules overridden by matching `#@#` exceptions.
 * Global exceptions (`domains: []` and `excludedDomains: []`) suppress matching selectors cleanly;
 * domain-specific exceptions suppress matching domain-scoped or matching global selectors cleanly.
 * @param {Array<Record<string, any>>} rules
 * @returns {{ rules: Array<Record<string, any>>, exceptions: Array<Record<string, any>>, duplicateCount: number, exceptedCount: number }}
 */
export function deduplicateCosmeticRules(rules) {
  if (!Array.isArray(rules) || rules.length === 0) {
    return { rules: [], exceptions: [], duplicateCount: 0, exceptedCount: 0 };
  }

  const globalExceptionSelectors = new Set();
  const domainExceptionMap = new Map();
  const exceptions = [];
  const seenExceptions = new Set();

  for (const rule of rules) {
    if (!rule || rule.kind !== 'cosmetic' || !rule.isException) continue;
    const domains = normalizeSortedList(rule.domains);
    const excludedDomains = normalizeSortedList(rule.excludedDomains);
    const selector = String(rule.selector || '').trim();
    if (!selector) continue;

    const exKey = `${domains.join(',')}|${excludedDomains.join(',')}|${selector}`;
    if (!seenExceptions.has(exKey)) {
      seenExceptions.add(exKey);
      exceptions.push({ ...rule, domains, excludedDomains, selector });
    }

    if (domains.length === 0 && excludedDomains.length === 0) {
      globalExceptionSelectors.add(selector);
    } else {
      for (const domain of domains) {
        if (!domainExceptionMap.has(domain)) {
          domainExceptionMap.set(domain, new Set());
        }
        domainExceptionMap.get(domain).add(selector);
      }
    }
  }

  const seenRules = new Set();
  const activeRules = [];
  let duplicateCount = 0;
  let exceptedCount = 0;

  for (const rule of rules) {
    if (!rule || rule.kind !== 'cosmetic' || rule.isException) continue;
    const selector = String(rule.selector || '').trim();
    if (!selector) continue;

    if (globalExceptionSelectors.has(selector)) {
      exceptedCount += 1;
      continue;
    }

    let domains = normalizeSortedList(rule.domains);
    const excludedDomains = normalizeSortedList(rule.excludedDomains);

    // Exclude any domain explicitly suppressed by `#@#`
    if (domains.length > 0) {
      const remainingDomains = domains.filter((d) => !domainExceptionMap.get(d)?.has(selector));
      if (remainingDomains.length === 0) {
        exceptedCount += 1;
        continue;
      }
      domains = remainingDomains;
    } else {
      // Global `##selector` with domain exception becomes `excludedDomains`
      for (const [domain, exceptedSelectors] of domainExceptionMap.entries()) {
        if (exceptedSelectors.has(selector) && !excludedDomains.includes(domain)) {
          excludedDomains.push(domain);
        }
      }
      excludedDomains.sort();
    }

    const key = `${domains.join(',')}|${excludedDomains.join(',')}|${selector}`;
    if (seenRules.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seenRules.add(key);

    activeRules.push({
      ...rule,
      domains,
      excludedDomains,
      selector,
    });
  }

  return { rules: activeRules, exceptions, duplicateCount, exceptedCount };
}
