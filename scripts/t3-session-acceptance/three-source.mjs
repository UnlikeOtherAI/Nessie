import { isDeepStrictEqual as equal } from 'node:util';
import { createReadBudget, requireObservation as need } from './bounds.mjs';

export const sessionSources = Object.freeze(['t3', 'codex', 'claude']);

// A verifier observation, not a replacement session DTO. value remains the
// original, privacy-projected object; group and row arrays retain observed order.
export async function collectSourcePages(readPage, expected, options) {
  const budget = createReadBudget(options);
  const groups = [];
  const cursors = new Set();
  let cursor = null;
  let watermark;
  do {
    const page = await budget.read(bounds => readPage({ ...expected, cursor }, bounds));
    need(page.source === expected.source && page.computerId === expected.computerId, 'wrong-source');
    need(page.availability === 'available', 'source-unavailable');
    need(page.watermark !== undefined && page.watermark !== null, 'missing-source-watermark');
    watermark ??= page.watermark;
    need(equal(watermark, page.watermark), 'different-source-watermarks');
    need(Array.isArray(page.groups) && (page.nextCursor === null
      || typeof page.nextCursor === 'string' && page.nextCursor.length > 0), 'invalid-source-page');
    // Whole group records must be supplied in original order. A split group
    // requires the owning original reducer, not a concatenate-and-sort shortcut.
    groups.push(...page.groups);
    cursor = page.nextCursor;
    if (cursor !== null) {
      need(!cursors.has(cursor), 'nonadvancing-source-cursor');
      cursors.add(cursor);
    } else need(page.complete === true, 'incomplete-source');
  } while (cursor !== null);
  return { ...expected, availability: 'available', complete: true, watermark, groups };
}

export function compareThreeSources(originals, target) {
  const blockers = new Set();
  const mismatches = {};
  const add = key => { mismatches[key] = (mismatches[key] ?? 0) + 1; };
  const block = key => blockers.add(key);
  if (!Array.isArray(originals) || !target || !Array.isArray(target.computers)) {
    return { status: 'blocked', blockers: ['missing-three-source-producers'], mismatches };
  }
  function index(items, key, category) {
    const result = new Map();
    for (const item of items) {
      const id = key(item);
      if (result.has(id)) add(`${category}-duplicate`);
      result.set(id, item);
    }
    return result;
  }
  const machines = index(originals, v => v.computerId, 'computer');
  const targets = index(target.computers, v => v.computerId, 'computer');
  if (!machines.size) block('empty-computer-manifest');
  for (const id of targets.keys()) if (!machines.has(id)) add('extra-computer');
  for (const [id, machine] of machines) {
    const dest = targets.get(id);
    if (!id || !dest) { block('missing-computer'); continue; }
    if (!Array.isArray(machine.sources) || !Array.isArray(dest.all)) { block('missing-source-manifest'); continue; }
    const sources = index(machine.sources, v => v.source, 'source');
    if (!equal(machine.sources.map(s => s.source), sessionSources)) block('incomplete-source-manifest');
    if (!equal(dest.all.map(s => s.source), sessionSources)) add('all-section-order-or-membership');
    for (const name of sessionSources) {
      const original = sources.get(name);
      const filtered = dest.filters?.[name];
      const combined = dest.all.find(s => s.source === name);
      if (!original || !filtered || !combined) { block('missing-source-filter'); continue; }
      if (!original.producer || !target.producer || original.producer === target.producer) {
        block('independent-producers-required');
      }
      if (original.availability !== 'available') {
        block('source-unavailable');
        if (filtered.availability !== original.availability || combined.availability !== original.availability) {
          add('unavailable-source-presented-as-empty');
        }
        continue;
      }
      for (const observation of [original, filtered, combined]) {
        if (observation.source !== name || observation.computerId !== id) add('wrong-source-identity');
        if (!observation.complete || observation.availability !== 'available') block('incomplete-source');
        if (!observation.watermark || !equal(original.watermark, observation.watermark)) {
          block('different-source-watermarks');
        }
        if (!original.privacyRevision || original.privacyRevision !== observation.privacyRevision
          || !original.contract || original.contract !== observation.contract
          || !equal(original.selection, observation.selection)) block('different-source-contract-or-selection');
        if (!Array.isArray(observation.groups)) { block('invalid-source-groups'); continue; }
        const groupKeys = new Set();
        const rowKeys = new Set();
        for (const group of observation.groups) {
          const key = JSON.stringify(group.identity);
          if (!Array.isArray(group.identity) || groupKeys.has(key)) add('invalid-or-duplicate-group');
          groupKeys.add(key);
          if (!Array.isArray(group.rows)) { block('invalid-source-rows'); continue; }
          for (const row of group.rows) {
            // [computer, application source, environment/native home, exact ID,
            // ...account overlay]. Linked native references stay in value.
            const rowKey = JSON.stringify([group.identity, row.identity]);
            if (!Array.isArray(row.identity) || row.identity.length < 4
              || row.identity[0] !== id || row.identity[1] !== name
              || row.identity.some(part => typeof part !== 'string' || part.length === 0)) add('wrong-source-identity');
            if (rowKeys.has(rowKey)) add('duplicate-source-row');
            rowKeys.add(rowKey);
            if (!Object.hasOwn(row, 'value')) block('missing-source-content');
          }
        }
      }
      if (!equal(original.groups, filtered.groups)) add(`${name}-filter-content-or-order`);
      if (!equal(original.groups, combined.groups)) add(`${name}-all-content-or-order`);
    }
  }
  return { status: blockers.size ? 'blocked' : Object.keys(mismatches).length ? 'different' : 'observations-equal',
    blockers: [...blockers], mismatches };
}
