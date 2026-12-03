/**
 * Offline Filter List Compiler Helper
 *
 * Compiles curated text filter lists in the documented MV3 syntax subset into
 * validated Chrome DNR JSON and plain cosmetic CSS without requiring runtime
 * parsing or remote code execution.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileFilterList, getCoreExclusionRules } from '../src/core/filter-engine/compiler.js';
import { isQuarantinedSelector } from '../src/content/ad-blocker/cosmetic-manager.js';

/**
 * Compiles one or more filter-list files from disk into validated DNR and CSS outputs.
 * @param {string[]} listPaths
 * @param {{ includeCoreExclusions?: boolean, startingId?: number }} [options={}]
 */
export function compileFilterListFiles(listPaths, options = {}) {
  const combinedText = listPaths
    .filter((filePath) => fs.existsSync(filePath))
    .map((filePath) => fs.readFileSync(filePath, 'utf8'))
    .join('\n');

  return compileFilterList(combinedText, options);
}

/**
 * Validates and compiles bundled lists defined in `src/lists/manifest.json`
 * into `src/rules/core-exclusions.json`, `src/rules/network-ads.json`, and
 * `src/rules/validated-cosmetic.css`. Throws on any unsafe/rejected/quarantined rule.
 * @param {string} [rootDir=process.cwd()]
 * @param {{ writeOutputs?: boolean }} [options={}]
 */
export function compileBundledFilterLists(rootDir = process.cwd(), { writeOutputs = true } = {}) {
  const listsDir = path.join(rootDir, 'src', 'lists');
  const rulesDir = path.join(rootDir, 'src', 'rules');
  const manifestPath = path.join(listsDir, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Bundled filter list manifest missing: ${manifestPath}`);
  }

  const listManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!listManifest || !Array.isArray(listManifest.lists) || listManifest.lists.length === 0) {
    throw new Error('Invalid src/lists/manifest.json: missing lists array');
  }

  const networkTexts = [];
  const cosmeticTexts = [];

  for (const entry of listManifest.lists) {
    if (!entry?.id || !entry?.file || !entry?.kind) {
      throw new Error(`Invalid bundled list entry in manifest: ${JSON.stringify(entry)}`);
    }
    const filePath = path.join(listsDir, entry.file);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Bundled list file missing: ${filePath}`);
    }
    const text = fs.readFileSync(filePath, 'utf8');
    if (entry.kind === 'network') {
      networkTexts.push(text);
    } else if (entry.kind === 'cosmetic') {
      cosmeticTexts.push(text);
    } else {
      throw new Error(`Unsupported bundled list kind: ${entry.kind}`);
    }
  }

  const coreExclusions = getCoreExclusionRules(1);
  const compiledNetwork = compileFilterList(networkTexts.join('\n'), {
    includeCoreExclusions: false,
    startingId: 1,
    source: 'bundled',
    pool: 'static',
  });

  if (
    compiledNetwork.unsupported.length > 0 ||
    compiledNetwork.rejectedNetwork.length > 0 ||
    compiledNetwork.quotaErrors.length > 0
  ) {
    throw new Error(
      `Bundled network filter validation failed: unsupported=${compiledNetwork.unsupported.length}, rejected=${compiledNetwork.rejectedNetwork.length}, quota=${compiledNetwork.quotaErrors.join(',')}`
    );
  }

  const compiledCosmetic = compileFilterList(cosmeticTexts.join('\n'), {
    includeCoreExclusions: false,
    cosmeticRootClass: 'yt-auto-resume-cosmetic-active.yt-auto-resume-tier-promoted',
  });

  const quarantinedHits = compiledCosmetic.cosmeticRules.filter((r) => isQuarantinedSelector(r.selector));
  if (
    compiledCosmetic.unsupported.length > 0 ||
    compiledCosmetic.rejectedCosmetic.length > 0 ||
    quarantinedHits.length > 0
  ) {
    throw new Error(
      `Bundled cosmetic filter validation failed: unsupported=${compiledCosmetic.unsupported.length}, rejected=${compiledCosmetic.rejectedCosmetic.length}, quarantined=${quarantinedHits.length}`
    );
  }

  const cosmeticCssSelectors = compiledCosmetic.cosmeticRules.map(
    (r) => `html.yt-auto-resume-cosmetic-active.yt-auto-resume-tier-promoted ${r.selector}:not([data-ytar-excepted="true"])`
  );
  const validatedCosmeticCss = cosmeticCssSelectors.length > 0
    ? `/** Generated from src/lists/youtube-cosmetic.txt by scripts/compile-filters.js */\n${cosmeticCssSelectors.join(',\n')} {\n  display: none !important;\n}\n`
    : '/* No active cosmetic selectors compiled */\n';

  if (writeOutputs) {
    fs.mkdirSync(rulesDir, { recursive: true });
    fs.writeFileSync(path.join(rulesDir, 'core-exclusions.json'), `${JSON.stringify(coreExclusions, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.join(rulesDir, 'network-ads.json'), `${JSON.stringify(compiledNetwork.networkRules, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.join(rulesDir, 'validated-cosmetic.css'), validatedCosmeticCss, 'utf8');
  }

  return {
    listManifest,
    coreExclusions,
    networkRules: compiledNetwork.networkRules,
    cosmeticRules: compiledCosmetic.cosmeticRules,
    validatedCosmeticCss,
  };
}

// Run cleanly when invoked directly as CLI
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    const res = compileBundledFilterLists(process.cwd());
    console.log(JSON.stringify({
      coreExclusions: res.coreExclusions.length,
      networkRules: res.networkRules.length,
      cosmeticRules: res.cosmeticRules.length,
    }, null, 2));
  } else {
    const result = compileFilterListFiles(args);
    console.log(JSON.stringify(result.stats, null, 2));
  }
}
