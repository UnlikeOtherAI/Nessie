// Strict validation for the generated Mobile UI screenshot catalogue in docs/design-system/mobile-ui/.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderCatalogueHtml } from './catalogue-html.mjs';

const PLATFORMS = ['ios', 'compose', 'rn'];
const FORM_FACTORS = ['phone', 'tablet'];
const THEMES = ['light', 'dark'];

export function fileSha256(absPath) {
  return createHash('sha256').update(readFileSync(absPath)).digest('hex').slice(0, 16);
}

export function listFilesRecursive(dir, rel = '') {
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

export function validateCatalogue(scanned, docsDir, { requireComplete = false } = {}) {
  const dataPath = join(docsDir, 'catalogue-data.json');
  const htmlPath = join(docsDir, 'index.html');
  const shotsDir = join(docsDir, 'screenshots');
  const problems = [];

  if (!existsSync(dataPath)) problems.push('docs/design-system/mobile-ui/catalogue-data.json is missing');
  if (!existsSync(htmlPath)) problems.push('docs/design-system/mobile-ui/index.html is missing');
  if (problems.length > 0) return problems;

  const committed = JSON.parse(readFileSync(dataPath, 'utf8'));
  if (committed.schema !== scanned.schema) {
    problems.push(`catalogue-data.json schema ${committed.schema} != ${scanned.schema}; run pnpm mobile-ui:catalogue`);
  }
  for (const plat of PLATFORMS) {
    if (committed.rendererVisualHashes?.[plat] !== scanned.rendererVisualHashes[plat]) {
      problems.push(
        `renderer visual hash for ${plat} changed (${committed.rendererVisualHashes?.[plat]} -> ${scanned.rendererVisualHashes[plat]}); run pnpm mobile-ui:catalogue`,
      );
    }
  }

  const committedById = new Map((committed.components ?? []).map((c) => [c.id, c]));
  const scannedById = new Map(scanned.components.map((c) => [c.id, c]));

  for (const comp of scanned.components) {
    const saved = committedById.get(comp.id);
    if (!saved) {
      problems.push(`${comp.id}: missing from catalogue-data.json`);
      continue;
    }
    if (saved.sourceHash !== comp.sourceHash) {
      problems.push(`${comp.id}: sourceHash changed (${saved.sourceHash} -> ${comp.sourceHash})`);
    }
    if (saved.visualHash !== comp.visualHash) {
      problems.push(`${comp.id}: visualHash changed (${saved.visualHash} -> ${comp.visualHash})`);
    }
    for (const field of ['swift', 'compose', 'reactNative', 'family', 'status', 'use', 'note']) {
      if (saved[field] !== comp[field]) {
        problems.push(`${comp.id}: "${field}" out of sync with catalogue/components.json`);
      }
    }
    if (JSON.stringify(saved.galleryPages) !== JSON.stringify(comp.galleryPages)) {
      problems.push(`${comp.id}: galleryPages out of sync`);
    }
    if (JSON.stringify(saved.examples) !== JSON.stringify(comp.examples)) {
      problems.push(`${comp.id}: examples out of sync`);
    }
    if (JSON.stringify(saved.sources) !== JSON.stringify(comp.sources)) {
      problems.push(`${comp.id}: declaring sources out of sync`);
    }
    if (comp.status === 'approved' && saved.approvedVisualHash && saved.approvedVisualHash !== comp.visualHash) {
      problems.push(
        `${comp.id}: marked approved, but visual inputs changed since approval (${saved.approvedVisualHash} -> ${comp.visualHash}); reset status to proposed or re-approve`,
      );
    }
  }
  for (const id of committedById.keys()) {
    if (!scannedById.has(id)) problems.push(`${id}: removed from library but still in catalogue-data.json`);
  }

  const scannedPages = new Map(scanned.pages.map((p) => [p.id, p]));
  const committedPages = new Map((committed.pages ?? []).map((p) => [p.id, p]));
  for (const [id, expected] of scannedPages) {
    const saved = committedPages.get(id);
    if (!saved) {
      problems.push(`Gallery page "${id}" is missing from catalogue-data.json`);
    } else if (JSON.stringify(saved) !== JSON.stringify(expected)) {
      problems.push(`Gallery page "${id}" metadata or docs out of sync with source`);
    }
  }
  for (const id of committedPages.keys()) {
    if (!scannedPages.has(id)) problems.push(`Deleted gallery page "${id}" still listed in catalogue-data.json`);
  }

  const referencedShots = new Set();
  for (const [pageId, byPlat] of Object.entries(committed.screenshots ?? {})) {
    if (!scannedPages.has(pageId)) problems.push(`Screenshots present for unknown page "${pageId}"`);
    for (const [plat, byFactor] of Object.entries(byPlat)) {
      for (const [factor, byTheme] of Object.entries(byFactor)) {
        for (const [theme, rec] of Object.entries(byTheme)) {
          const rel = typeof rec === 'string' ? rec : rec?.path;
          if (!rel) {
            problems.push(`Malformed screenshot entry for ${pageId}/${plat}/${factor}/${theme}`);
            continue;
          }
          referencedShots.add(rel);
          const abs = join(docsDir, rel);
          if (!existsSync(abs)) {
            problems.push(`Missing screenshot referenced by catalogue: ${rel}`);
            continue;
          }
          if (typeof rec === 'object') {
            const actualSha = fileSha256(abs);
            const actualBytes = statSync(abs).size;
            if (rec.sha256 !== actualSha || rec.bytes !== actualBytes) {
              problems.push(`Screenshot integrity mismatch for ${rel} (file modified without updating manifest)`);
            }
          }
        }
      }
    }
  }

  for (const file of listFilesRecursive(shotsDir)) {
    const rel = `screenshots/${file}`;
    if (!referencedShots.has(rel)) problems.push(`Untracked screenshot in catalogue folder: ${rel}`);
  }

  if (requireComplete) {
    for (const page of scanned.pages) {
      for (const plat of ['ios', 'compose']) {
        for (const factor of FORM_FACTORS) {
          for (const theme of THEMES) {
            const rec = committed.screenshots?.[page.id]?.[plat]?.[factor]?.[theme];
            if (!rec) {
              problems.push(`Missing required capture: ${plat}/${factor}/${page.id}-${theme}`);
            } else if (rec.capturedVisualHash !== scanned.rendererVisualHashes[plat]) {
              problems.push(
                `Stale capture: ${plat}/${factor}/${page.id}-${theme} (${rec.capturedVisualHash} != ${scanned.rendererVisualHashes[plat]})`,
              );
            }
          }
        }
      }
    }
  }

  const expectedHtml = renderCatalogueHtml(committed);
  const actualHtml = readFileSync(htmlPath, 'utf8').replace(/\r\n/g, '\n');
  if (actualHtml !== expectedHtml) {
    problems.push('docs/design-system/mobile-ui/index.html is out of date; run pnpm mobile-ui:catalogue');
  }
  return problems;
}
