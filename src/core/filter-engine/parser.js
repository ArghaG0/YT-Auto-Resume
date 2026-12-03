/**
 * Limited Filter List Syntax Parser (MV3 Documented Subset)
 *
 * Explicitly supports ONLY a bounded, auditable subset of filter syntax compatible
 * with static/dynamic Chrome Declarative Net Request (`urlFilter`) and plain CSS
 * cosmetic selectors (`##` / `#@#`). Does NOT claim full uBlock Origin or AdGuard
 * filter-list compatibility: procedural selectors, scriptlets (`+js`), and complex
 * modifiers (`$removeparam`, `$csp`, `$redirect`, `$replace`) are rejected cleanly.
 */

export const SUPPORTED_RESOURCE_TYPES = Object.freeze({
  script: 'script',
  image: 'image',
  stylesheet: 'stylesheet',
  font: 'font',
  media: 'media',
  xmlhttprequest: 'xmlhttprequest',
  xhr: 'xmlhttprequest',
  sub_frame: 'sub_frame',
  subdocument: 'sub_frame',
  ping: 'ping',
  beacon: 'ping',
  other: 'other',
});

const UNSUPPORTED_COSMETIC_MARKERS = [
  '##+js(',
  '#@#+js(',
  '#$#',
  '#@$#',
  '#?#',
  '#@?#',
];

const UNSUPPORTED_PROCEDURAL_PSEUDOS = [
  ':has-text(',
  ':upward(',
  ':matches-css(',
  ':style(',
  ':remove(',
  ':xpath(',
  ':-abp-',
  ':watch-attr(',
];

/**
 * Splits a `$domain=a.com|~b.com` modifier or cosmetic domain prefix safely.
 * @param {string} rawDomains
 * @param {string} delimiter
 * @returns {{ domains: string[], excludedDomains: string[], valid: boolean }}
 */
function parseDomainList(rawDomains, delimiter) {
  const domains = [];
  const excludedDomains = [];
  if (!rawDomains) {
    return { domains, excludedDomains, valid: true };
  }

  const tokens = rawDomains.split(delimiter).map((t) => t.trim().toLowerCase()).filter(Boolean);
  for (const token of tokens) {
    const isNegated = token.startsWith('~');
    const clean = isNegated ? token.slice(1) : token;
    if (!clean || /[\s/\\*?[\]{}]/.test(clean)) {
      return { domains: [], excludedDomains: [], valid: false };
    }
    if (isNegated) {
      excludedDomains.push(clean);
    } else {
      domains.push(clean);
    }
  }

  return { domains, excludedDomains, valid: true };
}

/**
 * Parses a single filter list line within the documented MV3 syntax subset.
 * @param {string} rawLine
 * @returns {Record<string, any>}
 */
export function parseFilterLine(rawLine) {
  const raw = typeof rawLine === 'string' ? rawLine.trim() : '';

  if (!raw || raw.startsWith('!') || raw.startsWith('[Adblock')) {
    return { kind: 'comment', raw };
  }

  // 1. Explicitly reject scriptlet & procedural filter markers
  for (const marker of UNSUPPORTED_COSMETIC_MARKERS) {
    if (raw.includes(marker)) {
      return {
        kind: 'unsupported',
        reason: `unsupported_procedural_syntax:${marker}`,
        raw,
      };
    }
  }

  // 2. Cosmetic exception (#@#) & cosmetic rule (##)
  const isCosmeticException = raw.includes('#@#');
  const cosmeticSeparator = isCosmeticException ? '#@#' : raw.includes('##') ? '##' : null;

  if (cosmeticSeparator) {
    const sepIndex = raw.indexOf(cosmeticSeparator);
    const rawDomainPrefix = raw.slice(0, sepIndex).trim();
    const selector = raw.slice(sepIndex + cosmeticSeparator.length).trim();

    if (!selector) {
      return { kind: 'unsupported', reason: 'empty_cosmetic_selector', raw };
    }

    const lowerSelector = selector.toLowerCase();
    for (const pseudo of UNSUPPORTED_PROCEDURAL_PSEUDOS) {
      if (lowerSelector.includes(pseudo)) {
        return {
          kind: 'unsupported',
          reason: `unsupported_procedural_pseudo:${pseudo}`,
          raw,
        };
      }
    }

    const domainInfo = parseDomainList(rawDomainPrefix, ',');
    if (!domainInfo.valid) {
      return { kind: 'unsupported', reason: 'invalid_cosmetic_domain_scope', raw };
    }

    return {
      kind: 'cosmetic',
      isException: isCosmeticException,
      domains: domainInfo.domains,
      excludedDomains: domainInfo.excludedDomains,
      selector,
      raw,
    };
  }

  // 3. Network rule (subset: optional @@ prefix + urlFilter + optional $modifiers)
  const isAllow = raw.startsWith('@@');
  const body = isAllow ? raw.slice(2).trim() : raw;
  const dollarIndex = body.lastIndexOf('$');

  const rawPattern = (dollarIndex >= 0 ? body.slice(0, dollarIndex) : body).trim();
  const rawModifiers = dollarIndex >= 0 ? body.slice(dollarIndex + 1).trim() : '';

  if (!rawPattern) {
    return { kind: 'unsupported', reason: 'empty_network_pattern', raw };
  }

  // Explicitly reject raw regex literals (/pattern/) in this documented urlFilter subset
  if (rawPattern.startsWith('/') && rawPattern.endsWith('/') && rawPattern.length >= 2) {
    return { kind: 'unsupported', reason: 'unsupported_regex_literal', raw };
  }

  // Require meaningful pattern entropy (reject bare wildcards like `*` or `^`)
  const nonWildcardChars = rawPattern.replace(/[*|^]/g, '');
  if (nonWildcardChars.length < 3) {
    return { kind: 'unsupported', reason: 'pattern_too_broad', raw };
  }

  let initiatorDomains = [];
  let excludedInitiatorDomains = [];
  let domainType = null;
  let isBadfilter = false;
  const resourceTypes = [];

  if (rawModifiers) {
    const parts = rawModifiers.split(',').map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      const lower = part.toLowerCase();

      if (lower.startsWith('domain=')) {
        const domainSpec = part.slice('domain='.length).trim();
        const parsedDomains = parseDomainList(domainSpec, '|');
        if (!parsedDomains.valid) {
          return { kind: 'unsupported', reason: 'invalid_domain_modifier', raw };
        }
        initiatorDomains = parsedDomains.domains;
        excludedInitiatorDomains = parsedDomains.excludedDomains;
        continue;
      }

      if (lower === 'third-party' || lower === '3p') {
        if (domainType === 'firstParty') {
          return { kind: 'unsupported', reason: 'conflicting_domain_type', raw };
        }
        domainType = 'thirdParty';
        continue;
      }

      if (lower === '~third-party' || lower === 'first-party' || lower === '1p') {
        if (domainType === 'thirdParty') {
          return { kind: 'unsupported', reason: 'conflicting_domain_type', raw };
        }
        domainType = 'firstParty';
        continue;
      }

      if (lower === 'badfilter') {
        isBadfilter = true;
        continue;
      }

      if (SUPPORTED_RESOURCE_TYPES[lower]) {
        const mapped = SUPPORTED_RESOURCE_TYPES[lower];
        if (!resourceTypes.includes(mapped)) {
          resourceTypes.push(mapped);
        }
        continue;
      }

      return { kind: 'unsupported', reason: `unsupported_modifier:${lower}`, raw };
    }
  }

  return {
    kind: 'network',
    action: isAllow ? 'allow' : 'block',
    urlFilter: rawPattern,
    initiatorDomains,
    excludedInitiatorDomains,
    domainType,
    resourceTypes,
    isBadfilter,
    raw,
  };
}

/**
 * Parses a multi-line filter list string cleanly within the documented syntax subset.
 * @param {string} listText
 * @returns {{ networkRules: object[], cosmeticRules: object[], comments: object[], unsupported: object[] }}
 */
export function parseFilterList(listText) {
  const networkRules = [];
  const cosmeticRules = [];
  const comments = [];
  const unsupported = [];

  if (typeof listText !== 'string' || !listText) {
    return { networkRules, cosmeticRules, comments, unsupported };
  }

  const lines = listText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const parsed = parseFilterLine(lines[i]);
    const entry = { ...parsed, lineNumber: i + 1 };

    if (entry.kind === 'comment') {
      comments.push(entry);
    } else if (entry.kind === 'network') {
      networkRules.push(entry);
    } else if (entry.kind === 'cosmetic') {
      cosmeticRules.push(entry);
    } else {
      unsupported.push(entry);
    }
  }

  return { networkRules, cosmeticRules, comments, unsupported };
}
