#!/usr/bin/env node

// Generates or checks the always-up-to-date Mobile UI screenshot catalogue in
// `docs/design-system/mobile-ui/` (catalogue-data.json, index.html, and optimized screenshots).
//
// Usage:
//   node packages/mobile-ui/scripts/build-catalogue.mjs [--write]
//     [--ios-snapshots <dir>] [--android-snapshots <dir>] [--rn-snapshots <dir>]
//   node packages/mobile-ui/scripts/build-catalogue.mjs --check

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCatalogueHtml } from './catalogue-html.mjs';
import { scanCatalogue } from './catalogue-scan.mjs';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(pkgRoot, '../..');
const docsDir = join(repoRoot, 'docs/design-system/mobile-ui');
const shotsDir = join(docsDir, 'screenshots');
const dataPath = join(docsDir, 'catalogue-data.json');
const htmlPath = join(docsDir, 'index.html');

function parseArgs(argv) {
  const opts = {
    check: false,
    iosSnapshots: null,
    androidSnapshots: null,
    rnSnapshots: null,
    noOptimize: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') opts.check = true;
    else if (arg === '--no-optimize') opts.noOptimize = true;
    else if (arg === '--ios-snapshots' && argv[i + 1]) opts.iosSnapshots = resolve(argv[++i]);
    else if (arg === '--android-snapshots' && argv[i + 1]) opts.androidSnapshots = resolve(argv[++i]);
    else if (arg === '--rn-snapshots' && argv[i + 1]) opts.rnSnapshots = resolve(argv[++i]);
  }
  return opts;
}

function hasFfmpeg() {
  const check = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  return check.status === 0;
}

function listFilesRecursive(dir, rel = '') {
  const target = rel ? join(dir, rel) : dir;
  if (!existsSync(target)) return [];
  const out = [];
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFilesRecursive(dir, next));
    else out.push(next);
  }
  return out.sort();
}

function ingestPlatformSnapshots(platform, srcDir, useWebp) {
  if (!srcDir || !existsSync(srcDir)) return 0;
  let ingested = 0;
  const files = listFilesRecursive(srcDir).filter((rel) => /\.(png|webp)$/i.test(rel));
  for (const rel of files) {
    const parts = rel.split('/');
    // Supports either `<formFactor>/<page>-<theme>.png` or flat `<page>-<theme>.png` (defaults to phone).
    const formFactor = parts.length >= 2 && (parts[0] === 'phone' || parts[0] === 'tablet') ? parts[0] : 'phone';
    const base = parts[parts.length - 1];
    const match = base.match(/^(.+)-(light|dark)\.(png|webp)$/i);
    if (!match) continue;
    const [, pageId, theme, ext] = match;
    const targetDir = join(shotsDir, platform, formFactor);
    mkdirSync(targetDir, { recursive: true });
    const srcAbs = join(srcDir, rel);
    const maxWidth = formFactor === 'tablet' ? 980 : 720;

    if (useWebp && ext.toLowerCase() === 'png') {
      const destWebp = join(targetDir, `${pageId}-${theme}.webp`);
      const destPng = join(targetDir, `${pageId}-${theme}.png`);
      const conv = spawnSync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          srcAbs,
          '-vf',
          `scale='min(${maxWidth},iw)':-2`,
          '-c:v',
          'libwebp',
          '-quality',
          '84',
          '-compression_level',
          '6',
          destWebp,
        ],
        { stdio: 'ignore' },
      );
      if (conv.status === 0 && existsSync(destWebp)) {
        if (existsSync(destPng)) rmSync(destPng);
        ingested += 1;
        continue;
      }
    }
    const dest = join(targetDir, `${pageId}-${theme}.${ext.toLowerCase()}`);
    copyFileSync(srcAbs, dest);
    ingested += 1;
  }
  return ingested;
}

function indexExistingScreenshots(validPageIds) {
  const index = {};
  const files = listFilesRecursive(shotsDir).filter((rel) => /\.(png|webp)$/i.test(rel));
  for (const rel of files) {
    const match = rel.match(/^(ios|compose|rn)\/(phone|tablet)\/(.+)-(light|dark)\.(webp|png)$/);
    if (!match) continue;
    const [, platform, formFactor, pageId, theme] = match;
    if (!validPageIds.has(pageId)) continue;
    index[pageId] ??= {};
    index[pageId][platform] ??= {};
    index[pageId][platform][formFactor] ??= {};
    index[pageId][platform][formFactor][theme] = `screenshots/${rel}`;
  }
  return index;
}

function mergeTracking(scanned, previous, capturedPlatforms) {
  const prevById = new Map((previous?.components ?? []).map((c) => [c.id, c]));
  const today = new Date().toISOString().slice(0, 10);
  const refreshedShots = capturedPlatforms.length > 0;

  return {
    ...scanned,
    components: scanned.components.map((comp) => {
      const prev = prevById.get(comp.id);
      const changeLog = Array.isArray(prev?.changeLog) ? [...prev.changeLog] : [];
      if (!prev) {
        changeLog.unshift({
          date: comp.recentCommits[0]?.date ?? today,
          event: 'Catalogued',
          sourceHash: comp.sourceHash,
          note: `Initial tracked entry (${comp.status})`,
        });
      } else if (prev.sourceHash !== comp.sourceHash) {
        changeLog.unshift({
          date: comp.recentCommits[0]?.date ?? today,
          event: 'Updated',
          sourceHash: comp.sourceHash,
          note: prev.status !== comp.status ? `Status ${prev.status} → ${comp.status}` : 'Component or token source changed',
        });
      } else if (prev.status !== comp.status) {
        changeLog.unshift({
          date: today,
          event: 'Status changed',
          sourceHash: comp.sourceHash,
          note: `${prev.status} → ${comp.status}`,
        });
      }
      return {
        ...comp,
        capturedSourceHash: refreshedShots ? comp.sourceHash : (prev?.capturedSourceHash ?? comp.sourceHash),
        changeLog: changeLog.slice(0, 20),
      };
    }),
  };
}

function runCheck(scanned) {
  const problems = [];
  if (!existsSync(dataPath)) problems.push('docs/design-system/mobile-ui/catalogue-data.json is missing');
  if (!existsSync(htmlPath)) problems.push('docs/design-system/mobile-ui/index.html is missing');
  if (problems.length > 0) return problems;

  const committed = JSON.parse(readFileSync(dataPath, 'utf8'));
  const committedById = new Map((committed.components ?? []).map((c) => [c.id, c]));
  const scannedById = new Map(scanned.components.map((c) => [c.id, c]));

  for (const comp of scanned.components) {
    const saved = committedById.get(comp.id);
    if (!saved) {
      problems.push(`${comp.id}: missing from docs/design-system/mobile-ui/catalogue-data.json`);
      continue;
    }
    if (saved.sourceHash !== comp.sourceHash) {
      problems.push(`${comp.id}: source changed (${saved.sourceHash} -> ${comp.sourceHash}); run pnpm mobile-ui:catalogue`);
    }
    for (const field of ['swift', 'compose', 'reactNative', 'family', 'status', 'use']) {
      if (saved[field] !== comp[field]) {
        problems.push(`${comp.id}: "${field}" out of sync with catalogue/components.json`);
      }
    }
  }
  for (const id of committedById.keys()) {
    if (!scannedById.has(id)) problems.push(`${id}: removed from library but still in catalogue-data.json`);
  }

  const validPages = new Set(scanned.pages.map((p) => p.id));
  const savedPages = new Set((committed.pages ?? []).map((p) => p.id));
  for (const pageId of validPages) {
    if (!savedPages.has(pageId)) problems.push(`Gallery page "${pageId}" is missing from catalogue-data.json`);
  }

  const referencedShots = new Set();
  for (const byPlat of Object.values(committed.screenshots ?? {})) {
    for (const byFactor of Object.values(byPlat)) {
      for (const byTheme of Object.values(byFactor)) {
        for (const rel of Object.values(byTheme)) {
          referencedShots.add(rel);
          if (!existsSync(join(docsDir, rel))) problems.push(`Missing screenshot referenced by catalogue: ${rel}`);
        }
      }
    }
  }
  for (const file of listFilesRecursive(shotsDir)) {
    const rel = `screenshots/${file}`;
    if (!referencedShots.has(rel)) problems.push(`Untracked screenshot in catalogue folder: ${rel}`);
  }

  const expectedHtml = renderCatalogueHtml(committed);
  const actualHtml = readFileSync(htmlPath, 'utf8').replace(/\r\n/g, '\n');
  if (actualHtml !== expectedHtml) {
    problems.push('docs/design-system/mobile-ui/index.html is out of date; run pnpm mobile-ui:catalogue');
  }
  return problems;
}

const opts = parseArgs(process.argv.slice(2));
const scanned = scanCatalogue(repoRoot, pkgRoot, {
  includeGitHistory: !opts.check,
  includeProductionUsages: !opts.check,
});

if (opts.check) {
  const problems = runCheck(scanned);
  if (problems.length > 0) {
    console.error(`Mobile UI screenshot catalogue is out of date (${problems.length}):`);
    for (const problem of problems.slice(0, 40)) console.error(`  - ${problem}`);
    if (problems.length > 40) console.error(`  … and ${problems.length - 40} more`);
    console.error('Run `pnpm mobile-ui:catalogue` to refresh docs/design-system/mobile-ui/.');
    process.exit(1);
  }
  console.log(
    `Mobile UI screenshot catalogue: ${scanned.components.length} components and ` +
      `${scanned.pages.length} gallery pages tracked and up to date.`,
  );
  process.exit(0);
}

mkdirSync(docsDir, { recursive: true });
mkdirSync(shotsDir, { recursive: true });

const useWebp = !opts.noOptimize && hasFfmpeg();
const sources = [
  ['ios', opts.iosSnapshots ?? join(pkgRoot, 'ios/.artifacts/snapshots')],
  ['compose', opts.androidSnapshots ?? join(pkgRoot, 'android/.artifacts/snapshots')],
  ['rn', opts.rnSnapshots],
];
const capturedPlatforms = [];
for (const [platform, dir] of sources) {
  const count = ingestPlatformSnapshots(platform, dir, useWebp);
  if (count > 0) {
    capturedPlatforms.push(`${platform}:${count}`);
    console.log(`Ingested ${count} ${platform} screenshot(s) from ${dir}${useWebp ? ' (WebP)' : ''}`);
  }
}

const previous = existsSync(dataPath) ? JSON.parse(readFileSync(dataPath, 'utf8')) : null;
const merged = mergeTracking(scanned, previous, capturedPlatforms);
const validPageIds = new Set(merged.pages.map((p) => p.id));
merged.screenshots = indexExistingScreenshots(validPageIds);

writeFileSync(dataPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
writeFileSync(htmlPath, renderCatalogueHtml(merged), 'utf8');

const totalShots = listFilesRecursive(shotsDir).length;
console.log(
  `Wrote docs/design-system/mobile-ui/index.html & catalogue-data.json ` +
    `(${merged.components.length} components, ${merged.pages.length} pages, ${totalShots} screenshots).`,
);
