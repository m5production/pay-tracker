import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const scriptsDir = fileURLToPath(new URL('.', import.meta.url));
const webRoot = resolve(scriptsDir, '..');
const distDir = join(webRoot, 'dist');
const assetsDir = join(distDir, 'assets');
const budget = JSON.parse(readFileSync(join(webRoot, 'bundle-budget.json'), 'utf8'));

function formatSize(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function gzipSize(fileName) {
  return gzipSync(readFileSync(join(assetsDir, fileName))).length;
}

if (!existsSync(join(distDir, 'index.html')) || !existsSync(assetsDir)) {
  console.error('[bundle-budget] dist not found; run vite build first');
  process.exit(1);
}

const html = readFileSync(join(distDir, 'index.html'), 'utf8');
const initialAssets = new Set(
  [...html.matchAll(/(?:src|href)="\/assets\/([^"]+)"/g)].map((match) => match[1]),
);
const assetFiles = readdirSync(assetsDir);
const failures = [];

for (const asset of initialAssets) {
  if (!assetFiles.includes(asset)) {
    failures.push(`initial asset referenced by index.html is missing: ${asset}`);
  }
}

const initialJsFiles = assetFiles.filter((file) => initialAssets.has(file) && file.endsWith('.js'));
const initialCssFiles = assetFiles.filter(
  (file) => initialAssets.has(file) && file.endsWith('.css'),
);
if (initialJsFiles.length === 0) {
  failures.push('no initial JS assets found in index.html');
}
if (initialCssFiles.length === 0) {
  failures.push('no initial CSS assets found in index.html');
}

const initialJsSize = initialJsFiles.reduce((total, file) => total + gzipSize(file), 0);
const initialCssSize = initialCssFiles.reduce((total, file) => total + gzipSize(file), 0);
const lazyChunks = assetFiles
  .filter((file) => file.endsWith('.js') && !initialAssets.has(file))
  .map((file) => ({ file, size: gzipSize(file) }));
const largestLazyChunk = lazyChunks.reduce(
  (largest, chunk) => (chunk.size > largest.size ? chunk : largest),
  { file: null, size: 0 },
);

if (initialJsSize > budget.initialJsGzipBytes) {
  failures.push(
    `initial JS is ${formatSize(initialJsSize)}, budget is ${formatSize(budget.initialJsGzipBytes)}`,
  );
}
if (initialCssSize > budget.initialCssGzipBytes) {
  failures.push(
    `initial CSS is ${formatSize(initialCssSize)}, budget is ${formatSize(budget.initialCssGzipBytes)}`,
  );
}
for (const chunk of lazyChunks) {
  if (chunk.size > budget.lazyChunkGzipBytes) {
    failures.push(
      `lazy chunk ${chunk.file} is ${formatSize(chunk.size)}, budget is ${formatSize(budget.lazyChunkGzipBytes)}`,
    );
  }
}

console.log(
  `[bundle-budget] initial JS gzip: ${formatSize(initialJsSize)} / ${formatSize(budget.initialJsGzipBytes)}`,
);
console.log(
  `[bundle-budget] initial CSS gzip: ${formatSize(initialCssSize)} / ${formatSize(budget.initialCssGzipBytes)}`,
);
console.log(
  `[bundle-budget] largest lazy chunk gzip: ${formatSize(largestLazyChunk.size)} / ${formatSize(budget.lazyChunkGzipBytes)}${largestLazyChunk.file ? ` (${largestLazyChunk.file})` : ''}`,
);

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`[bundle-budget] ${failure}`);
  }
  process.exit(1);
}

console.log('[bundle-budget] OK');
