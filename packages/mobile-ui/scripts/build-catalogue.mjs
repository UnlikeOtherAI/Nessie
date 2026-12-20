#!/usr/bin/env node

// Generates or strictly validates the Mobile UI screenshot catalogue in `docs/design-system/mobile-ui/`
// (`catalogue-data.json`, `index.html`, and per-capture provenance-tracked screenshots).
//
// Usage:
//   node packages/mobile-ui/scripts/build-catalogue.mjs [--docs-dir <dir>]
//     [--ios-snapshots <dir>] [--android-snapshots <dir>] [--rn-snapshots <dir>]
//     [--ios-capture-hash <hash>] [--android-capture-hash <hash>] [--rn-capture-hash <hash>]
//     [--no-optimize]
//   node packages/mobile-ui/scripts/build-catalogue.mjs --check [--docs-dir <dir>] [--require-complete]

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCatalogueHtml } from './catalogue-html.mjs';
import { scanCatalogue } from './catalogue-scan.mjs';
import { fileSha256, listFilesRecursive, validateCatalogue } from './catalogue-validate.mjs';

export { validateCatalogue };

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(pkgRoot, '../..');

export function parseArgs(argv) {
  const opts = {
    check: false,
    requireComplete: false,
    docsDir: join(repoRoot, 'docs/design-system/mobile-ui'),
    iosSnapshots: null,
    androidSnapshots: null,
    rnSnapshots: null,
    captureHash: { ios: null, compose: null, rn: null },
    noOptimize: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') opts.check = true;
    else if (arg === '--require-complete') opts.requireComplete = true;
    else if (arg === '--no-optimize') opts.noOptimize = true;
    else if (arg === '--docs-dir' && argv[i + 1]) opts.docsDir = resolve(argv[++i]);
    else if (arg === '--ios-snapshots' && argv[i + 1]) opts.iosSnapshots = resolve(argv[++i]);
    else if (arg === '--android-snapshots' && argv[i + 1]) opts.androidSnapshots = resolve(argv[++i]);
    else if (arg === '--rn-snapshots' && argv[i + 1]) opts.rnSnapshots = resolve(argv[++i]);
    else if (arg === '--ios-capture-hash' && argv[i + 1]) opts.captureHash.ios = argv[++i];
    else if (arg === '--android-capture-hash' && argv[i + 1]) opts.captureHash.compose = argv[++i];
    else if (arg === '--rn-capture-hash' && argv[i + 1]) opts.captureHash.rn = argv[++i];
  }
  return opts;
}

function hasFfmpeg() {
  return spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
}

function ingestPlatformSnapshots({ shotsDir, platform, srcDir, useWebp, validPageIds, captureVisualHash, today }) {
  const imported = new Map();
  if (!srcDir) return imported;
  if (!existsSync(srcDir)) throw new Error(`Snapshot source directory does not exist: ${srcDir}`);

  const files = listFilesRecursive(srcDir).filter((rel) => /\.(png|webp)$/i.test(rel));
  for (const rel of files) {
    const parts = rel.split('/');
    const formFactor = parts.length >= 2 && (parts[0] === 'phone' || parts[0] === 'tablet') ? parts[0] : 'phone';
    const base = parts[parts.length - 1];
    const match = base.match(/^(.+)-(light|dark)\.(png|webp)$/i);
    if (!match) continue;
    const [, pageId, theme, ext] = match;
    if (!validPageIds.has(pageId)) continue;

    const targetDir = join(shotsDir, platform, formFactor);
    mkdirSync(targetDir, { recursive: true });
    const srcAbs = join(srcDir, rel);
    const maxWidth = formFactor === 'tablet' ? 980 : 720;
    const destWebp = join(targetDir, `${pageId}-${theme}.webp`);
    const destPng = join(targetDir, `${pageId}-${theme}.png`);
    let finalAbs = null;
    let finalRel = null;

    if (useWebp && ext.toLowerCase() === 'png') {
      const tmpWebp = `${destWebp}.tmp-${process.pid}.webp`;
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
          tmpWebp,
        ],
        { stdio: 'ignore' },
      );
      if (conv.status === 0 && existsSync(tmpWebp) && statSync(tmpWebp).size > 0) {
        renameSync(tmpWebp, destWebp);
        if (existsSync(destPng)) rmSync(destPng);
        finalAbs = destWebp;
        finalRel = `screenshots/${platform}/${formFactor}/${pageId}-${theme}.webp`;
      } else {
        rmSync(tmpWebp, { force: true });
      }
    }

    if (!finalAbs) {
      const finalExt = ext.toLowerCase();
      const dest = finalExt === 'webp' ? destWebp : destPng;
      const other = finalExt === 'webp' ? destPng : destWebp;
      const tmp = `${dest}.tmp-${process.pid}.${finalExt}`;
      copyFileSync(srcAbs, tmp);
      renameSync(tmp, dest);
      if (existsSync(other)) rmSync(other);
      finalAbs = dest;
      finalRel = `screenshots/${platform}/${formFactor}/${pageId}-${theme}.${finalExt}`;
    }

    imported.set(`${pageId}|${platform}|${formFactor}|${theme}`, {
      path: finalRel,
      sha256: fileSha256(finalAbs),
      bytes: statSync(finalAbs).size,
      capturedVisualHash: captureVisualHash,
      capturedAt: today,
      viewport: 'synthetic',
    });
  }
  return imported;
}

function normalizePriorShot(entry, docsDir) {
  if (!entry) return null;
  if (typeof entry === 'string') {
    const abs = join(docsDir, entry);
    if (!existsSync(abs)) return null;
    return {
      path: entry,
      sha256: fileSha256(abs),
      bytes: statSync(abs).size,
      capturedVisualHash: 'unverified-legacy',
      capturedAt: 'unknown',
      viewport: 'synthetic',
    };
  }
  const abs = join(docsDir, entry.path);
  if (!existsSync(abs)) return null;
  return { ...entry, sha256: fileSha256(abs), bytes: statSync(abs).size };
}

function buildScreenshotIndex(docsDir, shotsDir, validPageIds, previousShots, newlyImported) {
  const index = {};
  const keptRelPaths = new Set();

  for (const file of listFilesRecursive(shotsDir)) {
    const match = file.match(/^(ios|compose|rn)\/(phone|tablet)\/(.+)-(light|dark)\.(webp|png)$/);
    if (!match) {
      rmSync(join(shotsDir, file), { force: true });
      continue;
    }
    const [, platform, formFactor, pageId, theme] = match;
    if (!validPageIds.has(pageId)) {
      rmSync(join(shotsDir, file), { force: true });
      continue;
    }
    const key = `${pageId}|${platform}|${formFactor}|${theme}`;
    const rel = `screenshots/${file}`;
    const fresh = newlyImported.get(key);
    const prior = normalizePriorShot(previousShots?.[pageId]?.[platform]?.[formFactor]?.[theme], docsDir);

    let record;
    if (fresh) {
      if (fresh.path !== rel) {
        rmSync(join(shotsDir, file), { force: true });
        continue;
      }
      record = fresh;
    } else if (prior && prior.path === rel) {
      record = prior;
    } else {
      const abs = join(shotsDir, file);
      record = {
        path: rel,
        sha256: fileSha256(abs),
        bytes: statSync(abs).size,
        capturedVisualHash: 'unverified-legacy',
        capturedAt: 'unknown',
        viewport: 'synthetic',
      };
    }

    index[pageId] ??= {};
    index[pageId][platform] ??= {};
    index[pageId][platform][formFactor] ??= {};
    index[pageId][platform][formFactor][theme] = record;
    keptRelPaths.add(rel);
  }
  return { index, keptRelPaths };
}

function mergeTracking(scanned, previous, today) {
  const prevById = new Map((previous?.components ?? []).map((c) => [c.id, c]));
  const currentIds = new Set(scanned.components.map((c) => c.id));
  const removedComponents = Array.isArray(previous?.removedComponents) ? [...previous.removedComponents] : [];

  for (const [id, prev] of prevById) {
    if (!currentIds.has(id) && !removedComponents.some((r) => r.id === id)) {
      removedComponents.push({
        id,
        removedAt: today,
        lastSourceHash: prev.sourceHash,
        lastVisualHash: prev.visualHash ?? prev.sourceHash,
        changeLog: prev.changeLog ?? [],
      });
    }
  }

  return {
    ...scanned,
    removedComponents,
    components: scanned.components.map((comp) => {
      const prev = prevById.get(comp.id);
      const changeLog = Array.isArray(prev?.changeLog) ? [...prev.changeLog] : [];
      if (!prev) {
        changeLog.unshift({
          date: today,
          event: 'Catalogued',
          sourceHash: comp.sourceHash,
          visualHash: comp.visualHash,
          note: `Initial tracked entry (${comp.status})`,
        });
      } else {
        if (prev.sourceHash !== comp.sourceHash || prev.visualHash !== comp.visualHash) {
          changeLog.unshift({
            date: today,
            event: 'Updated',
            sourceHash: comp.sourceHash,
            visualHash: comp.visualHash,
            note: 'Component, helper, token or gallery source changed',
          });
        }
        if (prev.status !== comp.status) {
          changeLog.unshift({
            date: today,
            event: 'Status changed',
            sourceHash: comp.sourceHash,
            visualHash: comp.visualHash,
            note: `${prev.status} -> ${comp.status}`,
          });
        }
      }
      const approvedVisualHash =
        comp.status === 'approved'
          ? prev?.status === 'approved'
            ? (prev.approvedVisualHash ?? comp.visualHash)
            : comp.visualHash
          : null;
      return {
        ...comp,
        approvedVisualHash,
        changeLog,
      };
    }),
  };
}

export function runCli(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const dataPath = join(opts.docsDir, 'catalogue-data.json');
  const htmlPath = join(opts.docsDir, 'index.html');
  const shotsDir = join(opts.docsDir, 'screenshots');

  const scanned = scanCatalogue(repoRoot, pkgRoot, {
    includeGitHistory: !opts.check,
    includeProductionUsages: !opts.check,
  });

  if (opts.check) {
    const problems = validateCatalogue(scanned, opts.docsDir, { requireComplete: opts.requireComplete });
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
    return;
  }

  mkdirSync(opts.docsDir, { recursive: true });
  mkdirSync(shotsDir, { recursive: true });

  const today = new Date().toISOString().slice(0, 10);
  const useWebp = !opts.noOptimize && hasFfmpeg();
  const validPageIds = new Set(scanned.pages.map((p) => p.id));
  const newlyImported = new Map();

  const sources = [
    ['ios', opts.iosSnapshots],
    ['compose', opts.androidSnapshots],
    ['rn', opts.rnSnapshots],
  ];
  for (const [platform, dir] of sources) {
    if (!dir) continue;
    const captureVisualHash = opts.captureHash[platform] ?? scanned.rendererVisualHashes[platform];
    const imported = ingestPlatformSnapshots({
      shotsDir,
      platform,
      srcDir: dir,
      useWebp,
      validPageIds,
      captureVisualHash,
      today,
    });
    for (const [k, v] of imported) newlyImported.set(k, v);
    console.log(
      `Ingested ${imported.size} ${platform} screenshot(s) from ${dir}${useWebp ? ' (WebP)' : ''} [hash=${captureVisualHash}]`,
    );
  }

  const previous = existsSync(dataPath) ? JSON.parse(readFileSync(dataPath, 'utf8')) : null;
  const merged = mergeTracking(scanned, previous, today);
  const { index, keptRelPaths } = buildScreenshotIndex(
    opts.docsDir,
    shotsDir,
    validPageIds,
    previous?.screenshots ?? {},
    newlyImported,
  );
  merged.screenshots = index;

  writeFileSync(dataPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
  writeFileSync(htmlPath, renderCatalogueHtml(merged), 'utf8');
  console.log(
    `Wrote ${opts.docsDir}/index.html & catalogue-data.json ` +
      `(${merged.components.length} components, ${merged.pages.length} pages, ${keptRelPaths.size} screenshots).`,
  );
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) runCli();
