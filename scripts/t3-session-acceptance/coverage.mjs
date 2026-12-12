import { readFile } from 'node:fs/promises';

export const callerSurfaces = Object.freeze(['ui', 'webmcp', 'internal-mcp', 'external-mcp']);
export const requiredScenarios = Object.freeze(['success', 'denied', 'revoked', 'retry', 'reconnect']);

// Derive operation semantics from the existing canonical ledger. This is an
// acceptance inventory, not tool registration and not an implementation binding.
export async function readCapabilityMatrix() {
  const ledger = JSON.parse(await readFile(new URL(
    '../../executor/packages/protocol/src/t3-session/ledger.json', import.meta.url), 'utf8'));
  return Object.entries(ledger).flatMap(([family, entries]) => Object.entries(entries)
    .filter(([, entry]) => entry.descriptor && entry.status !== 'excluded')
    .map(([operation, entry]) => ({
      key: `${family}:${operation}`, operation, family,
      descriptor: entry.descriptor, kind: entry.kind ?? 'owner-contract-required',
      input: entry.inputCodec ?? 'owner-contract-required',
      result: entry.resultCodec ?? 'owner-contract-required',
      grants: entry.authority, targets: entry.targets, receipt: entry.receipt,
      sensitivity: entry.sensitivity, implementationSlot: entry.implementationSlot,
      bound: entry.bound === true,
      surfaces: Object.fromEntries(callerSurfaces.map(surface => [surface, 'binding-required'])),
    })));
}

export function assessCapabilityCoverage(matrix, delivered, executions) {
  const blockers = new Set();
  const rows = new Map(matrix.map(row => [row.key, row]));
  const seen = new Set();
  let covered = 0;
  for (const item of delivered) {
    if (seen.has(item.key)) blockers.add('duplicate-delivered-operation');
    seen.add(item.key);
    const row = rows.get(item.key);
    if (!row) { blockers.add('unclassified-delivered-operation'); continue; }
    if (!row.bound) blockers.add('unbound-delivered-operation');
    let complete = true;
    for (const surface of callerSurfaces) {
      for (const scenario of requiredScenarios) {
        const matches = executions.filter(run => run.key === item.key
          && run.surface === surface && run.scenario === scenario);
        if (matches.length !== 1 || matches[0].status !== 'observed'
          || matches[0].evidence !== 'live' || matches[0].revision !== item.revision
          || matches[0].canonicalOperation !== row.operation
          || matches[0].kind !== row.kind) {
          complete = false;
          blockers.add('missing-live-surface-scenario');
        }
      }
    }
    if (!item.revision || !/^[a-f0-9]{40}$/.test(item.revision)) blockers.add('missing-tested-revision');
    if (complete && row.bound) covered++;
  }
  if (!delivered.length) blockers.add('no-delivered-capabilities');
  return { status: blockers.size ? 'blocked' : 'coverage-observed', delivered: delivered.length,
    covered, blockers: [...blockers], parity: 'unclaimed' };
}
