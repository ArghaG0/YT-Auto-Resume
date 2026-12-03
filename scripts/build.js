import esbuild from 'esbuild';
import { compileBundledFilterLists } from './compile-filters.js';

console.log('Compiling and validating filter lists...');

try {
  const compiled = compileBundledFilterLists(process.cwd());
  console.log(
    `Compiled filter lists cleanly (${compiled.coreExclusions.length} core exclusions, ${compiled.networkRules.length} network rules, ${compiled.cosmeticRules.length} cosmetic rules).`
  );
} catch (err) {
  console.error('Filter list compilation failed:', err);
  process.exit(1);
}

console.log('Building extension bundles...');

try {
  await esbuild.build({
    entryPoints: [
      { in: 'src/content/content.js', out: 'content/content.bundle' },
      { in: 'src/background/background.js', out: 'background/background.bundle' },
      { in: 'src/popup/popup.js', out: 'popup/popup.bundle' },
      { in: 'src/options/options.js', out: 'options/options.bundle' },
    ],
    bundle: true,
    outdir: 'src',
    format: 'iife',
    target: ['chrome100'],
  });
  console.log('Build completed successfully.');
} catch (err) {
  console.error('Build failed:', err);
  process.exit(1);
}
