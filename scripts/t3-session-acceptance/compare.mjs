import { isDeepStrictEqual } from 'node:util';

export const upstreamRevision = '25bf84ab07f53f141c20239c63e383823a9d5ea0';
export const requiredSurfaces = [
  'retained', 'projects', 'home', 'pinned', 'archived', 'settled', 'nested',
  'filters', 'search', 'transcript', 'attachments', 'requests', 'events', 'tombstones',
];

// These records are observations of independently authorized interfaces, not imports.
// Arrays retain producer order. Object property order has no semantic significance.
export function compareObservations(source, target) {
  const mismatches = {};
  const blockers = new Set();
  const add = (kind, count = 1) => { mismatches[kind] = (mismatches[kind] ?? 0) + count; };
  if (!source || !target) return { status: 'blocked', blockers: ['missing-producer'], mismatches };
  if (source.producer === target.producer || !source.producer || !target.producer) {
    blockers.add('independent-producers-required');
  }
  if (source.upstreamRevision !== upstreamRevision || target.upstreamRevision !== upstreamRevision) {
    blockers.add('unqualified-contract-revision');
  }
  if (!source.privacyRevision || source.privacyRevision !== target.privacyRevision) {
    blockers.add('unqualified-privacy-projection');
  }
  if (!Array.isArray(source.machines) || !Array.isArray(target.machines)) {
    return { status: 'blocked', blockers: ['missing-machine-manifest'], mismatches };
  }
  const machineKey = (m) => JSON.stringify([m.computerId, m.environmentId, m.physicalSourceId]);
  const identity = (row) => JSON.stringify(row.identity);
  function index(rows, key, duplicate) {
    const result = new Map();
    for (const row of rows) {
      const id = key(row);
      if (result.has(id)) add(duplicate);
      result.set(id, row);
    }
    return result;
  }
  const sourceMachines = index(source.machines, machineKey, 'duplicate-machine');
  const targetMachines = index(target.machines, machineKey, 'duplicate-machine');
  if (!sourceMachines.size) blockers.add('empty-machine-manifest');
  for (const key of targetMachines.keys()) if (!sourceMachines.has(key)) add('wrong-machine');
  for (const [key, left] of sourceMachines) {
    const right = targetMachines.get(key);
    if (!right) { add('missing-machine'); continue; }
    if (![left, right].every((m) => m.computerId && m.environmentId && m.physicalSourceId)) {
      blockers.add('missing-machine-identity');
    }
    // Target must attest the original capture generation/sequence, not its own clock.
    if (!left.watermark || !isDeepStrictEqual(left.watermark, right.watermark)) {
      blockers.add('different-source-watermarks');
    }
    if (!left.complete || !right.complete) blockers.add('incomplete-machine-coverage');
    for (const surface of requiredSurfaces) {
      const a = left.surfaces?.[surface];
      const b = right.surfaces?.[surface];
      if (!a || !b) { blockers.add(`missing-${surface}`); continue; }
      if (!a.complete || !b.complete || a.nextCursor !== null || b.nextCursor !== null) {
        blockers.add(`incomplete-${surface}`);
      }
      if (!a.contract || a.contract !== b.contract || !isDeepStrictEqual(a.selection, b.selection)) {
        blockers.add(`different-${surface}-selection-or-contract`);
      }
      if (!Array.isArray(a.rows) || !Array.isArray(b.rows)) {
        blockers.add(`invalid-${surface}`); continue;
      }
      for (const row of [...a.rows, ...b.rows]) {
        // Exact opaque IDs, including native provider/account namespace, never labels.
        if (!Array.isArray(row.identity) || row.identity.length < 3
          || row.identity[0] !== left.environmentId || !row.identity[1] || !row.identity[2]) {
          add('wrong-machine-or-invalid-row-identity');
        }
        if (!Object.hasOwn(row, 'value')) blockers.add(`missing-${surface}-content`);
      }
      const ai = index(a.rows, identity, `${surface}-duplicate`);
      const bi = index(b.rows, identity, `${surface}-duplicate`);
      for (const id of ai.keys()) if (!bi.has(id)) add(`${surface}-omission`);
      for (const id of bi.keys()) if (!ai.has(id)) add(`${surface}-extra-or-stale`);
      if (!isDeepStrictEqual(a.rows.map(identity), b.rows.map(identity))) add(`${surface}-order`);
      for (const [id, row] of ai) {
        if (bi.has(id) && !isDeepStrictEqual(row.value, bi.get(id).value)) add(`${surface}-content`);
      }
    }
  }
  return {
    status: blockers.size ? 'blocked' : Object.keys(mismatches).length ? 'different' : 'observations-equal',
    // This does not certify admission, producer truthfulness, or rendered flows.
    blockers: [...blockers], mismatches,
  };
}
