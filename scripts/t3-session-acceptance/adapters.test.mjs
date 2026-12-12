import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadBudget } from './bounds.mjs';
import { createOriginalReadAdapter } from './original-reads.mjs';
import { collectSourcePages, compareThreeSources, sessionSources } from './three-source.mjs';
import { assessCapabilityCoverage, callerSurfaces, requiredScenarios, readCapabilityMatrix } from './coverage.mjs';
import { createToolReadTransport, runReadJourneys, readCallerSurfaces } from './journeys.mjs';
import { upstreamRevision } from './compare.mjs';

// Deliberately synthetic mechanics tests. Actual codecs have their own separate
// package-dependent gate; none of these callbacks establish admission or parity.
function adapter(overrides = {}, options) {
  return createOriginalReadAdapter({ codecs: { decode: (_name, value) => value },
    readHttp: async () => ({ snapshotSequence: 7, projection: { thread: { id: 'opaque:/č' } },
      historyCursor: 'first', hasMoreHistory: true }),
    readRpc: async () => ({ snapshotSequence: 7, threads: [] }), ...overrides }, options);
}

test('original HTTP names, string flags and opaque cursor survive every history page', async () => {
  const calls = [];
  const read = adapter({ readHttp: async (endpoint, input) => {
    calls.push({ endpoint, input });
    if (endpoint === 'threadBoundedSnapshot') return {
      snapshotSequence: 7, projection: { thread: { id: 'opaque:/č' } }, historyCursor: 'one', hasMoreHistory: true,
    };
    return { snapshotSequence: 7, items: [{ position: 0, sourceThreadId: 'parent', sourceItemId: input.query.cursor }],
      nextCursor: input.query.cursor === 'one' ? 'two' : null, hasMoreHistory: input.query.cursor === 'one' };
  } });
  const result = await read.history('opaque:/č', 7, 'work');
  assert.equal(result.pages.length, 2);
  assert.deepEqual(result.pages.map(p => p.items[0].position), [0, 0]);
  assert.equal(calls[0].input.params.threadId, 'opaque:/č');
  assert.equal(calls[0].input.query.compactIds, 'false');
  assert.equal(calls[1].input.query.view, 'work');
  assert.equal(calls[1].input.headers['x-t3-orchestration-protocol'], '2');
});

for (const [name, page, failure] of [
  ['cycle', { snapshotSequence: 7, nextCursor: 'first', hasMoreHistory: true }, 'nonadvancing-history-cursor'],
  ['watermark advance', { snapshotSequence: 8, nextCursor: null, hasMoreHistory: false }, 'different-source-watermarks'],
  ['incomplete tail', { snapshotSequence: 7, nextCursor: null, hasMoreHistory: true }, 'incomplete-history-cursor'],
]) test(`history rejects ${name}`, async () => {
  const replacement = adapter({ readHttp: async (endpoint) => endpoint === 'threadBoundedSnapshot'
    ? { snapshotSequence: 7, projection: { thread: { id: 'opaque:/č' } }, historyCursor: 'first', hasMoreHistory: true }
    : page });
  await assert.rejects(replacement.history('opaque:/č', 7), { message: failure });
});

test('older settled exhausts a full tied page without sorting returned rows', async () => {
  const inputs = [];
  const read = adapter({ readRpc: async (method, input) => {
    assert.equal(method, 'orchestration.getOlderSettledThreads');
    inputs.push(input);
    return { snapshotSequence: 7, threads: inputs.length === 1
      ? Array.from({ length: 50 }, (_, i) => ({ id: `z${i}`, settledAt: '2026-01-01T00:00:00Z' })) : [] };
  } });
  const pages = await read.olderSettled({ settledAt: '2026-02-01T00:00:00Z' }, 7);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].threads[0].id, 'z0');
  assert.equal(inputs[1].before.threadId, 'z49');
  assert.equal(Object.hasOwn(inputs[0], 'projectIds'), false);
});

test('older settled refuses repeated identities and archive refuses a new sequence', async () => {
  const read = adapter({ readRpc: async () => ({ snapshotSequence: 7,
    threads: [{ id: 'same' }, { id: 'same' }] }) });
  await assert.rejects(read.olderSettled({}, 7), { message: 'duplicate-settled-row' });
  await assert.rejects(adapter().archive(8), { message: 'different-source-watermarks' });
});

test('one shared read budget bounds pages and UTF-8 bytes', async () => {
  const budget = createReadBudget({ maxPages: 1, maxBytes: 8 });
  await budget.read(async () => 'č');
  await assert.rejects(budget.read(async () => 0), { message: 'read-page-bound' });
  await assert.rejects(createReadBudget({ maxBytes: 3 }).read(async () => 'č'), { message: 'read-byte-bound' });
});

test('abort refuses the next read without invoking the producer', async () => {
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(createReadBudget({ signal: abort.signal }).read(() => assert.fail()),
    { message: 'read-time-bound' });
});

function three() {
  const originals = [{ computerId: 'computer', sources: sessionSources.map(source => ({
    computerId: 'computer', producer: `independent-${source}`, source, availability: 'available', complete: true,
    watermark: { generation: `${source}-capture`, sequence: 7 }, contract: `${source}-read`,
    privacyRevision: 'qualified-fixture-policy', selection: { project: null }, groups: [{ identity: ['pinned'],
      rows: ['same', 'other'].map(id => ({ identity: ['computer', source, 'home-or-environment', id],
        value: { title: 'equal titles', associations: source === 't3' ? ['codex:same', 'claude:same'] : [] } })) }],
  })) }];
  const sources = structuredClone(originals[0].sources);
  return [originals, { producer: 'nessie-target', computers: [{ computerId: 'computer', all: sources,
    filters: Object.fromEntries(sources.map(s => [s.source, structuredClone(s)])) }] }];
}

test('three applications with identical IDs keep independent rows and associations', () => {
  assert.equal(compareThreeSources(...three()).status, 'observations-equal');
});

for (const source of sessionSources) {
  for (const view of ['filter', 'all']) test(`${source} ${view} rejects changed content and order`, () => {
    const [original, target] = three();
    const section = view === 'filter' ? target.computers[0].filters[source]
      : target.computers[0].all.find(s => s.source === source);
    section.groups[0].rows.reverse();
    const result = compareThreeSources(original, target);
    assert.equal(result.status, 'different');
    assert.ok(result.mismatches[`${source}-${view}-content-or-order`]);
    assert.ok(!JSON.stringify(result).includes('equal titles'));
  });
}

for (const [name, change] of [
  ['missing native inventory', original => { original[0].sources.pop(); }],
  ['unavailable native inventory', original => { original[0].sources[1].availability = 'unavailable'; }],
  ['source-to-source', (original, target) => { target.producer = original[0].sources[0].producer; }],
  ['watermark mismatch', (_original, target) => { target.computers[0].all[0].watermark.sequence++; }],
  ['incomplete native page', (_original, target) => { target.computers[0].filters.claude.complete = false; }],
]) test(`three-source comparison blocks ${name}`, () => {
  const pair = three();
  change(...pair);
  assert.equal(compareThreeSources(...pair).status, 'blocked');
});

test('All cannot deduplicate T3 identities into their linked native conversation', () => {
  const [original, target] = three();
  target.computers[0].all[0].groups[0].rows.shift();
  assert.equal(compareThreeSources(original, target).status, 'different');
});

test('native collector exhausts pages and preserves empty groups', async () => {
  const expected = { computerId: 'computer', source: 'codex' };
  const result = await collectSourcePages(async ({ cursor }) => ({ ...expected,
    availability: 'available', watermark: 'same', complete: true,
    groups: [{ identity: [cursor ?? 'first'], rows: [] }], nextCursor: cursor === null ? 'last' : null,
  }), expected);
  assert.deepEqual(result.groups.map(g => g.identity), [['first'], ['last']]);
});

test('native collector refuses cycles and cannot turn unavailable into empty', async () => {
  const expected = { computerId: 'computer', source: 'claude' };
  const page = { ...expected, availability: 'available', watermark: 'same', groups: [], nextCursor: 'loop' };
  await assert.rejects(collectSourcePages(async () => page, expected), { message: 'nonadvancing-source-cursor' });
  await assert.rejects(collectSourcePages(async () => ({ ...page, availability: 'unavailable' }), expected),
    { message: 'source-unavailable' });
});

test('capability matrix comes from committed original descriptors and carries stream contracts', async () => {
  const matrix = await readCapabilityMatrix();
  const stream = matrix.find(r => r.key === 'rpc:orchestration.subscribeThread');
  assert.equal(stream.kind, 'stream');
  assert.equal(stream.receipt, 'none');
  assert.equal(stream.surfaces.webmcp, 'binding-required');
  assert.ok(!matrix.some(r => r.key === 'rpc:guestShare.create'));
});

test('fixture and registration evidence cannot discharge live coverage', () => {
  const row = { key: 'rpc:read', operation: 'read', kind: 'finite', bound: true };
  const delivered = [{ key: row.key, revision: 'a'.repeat(40) }];
  const executions = callerSurfaces.flatMap(surface => requiredScenarios.map(scenario => ({
    key: row.key, surface, scenario, status: 'observed', evidence: 'fixture', revision: 'a'.repeat(40),
    canonicalOperation: 'read', kind: 'finite',
  })));
  assert.equal(assessCapabilityCoverage([row], delivered, executions).status, 'blocked');
  for (const run of executions) run.evidence = 'live';
  assert.equal(assessCapabilityCoverage([row], delivered, executions).status, 'coverage-observed');
  executions.pop();
  assert.equal(assessCapabilityCoverage([row], delivered, executions).status, 'blocked');
});

test('tool transport uses the supplied registry mapping and refuses unbound operations', async () => {
  const transport = createToolReadTransport(async (name, input) => {
    assert.equal(name, 'registered-fixture-name');
    assert.equal(input.operation, 'orchestration.shellSnapshot');
    return { structuredContent: { snapshotSequence: 7 } };
  }, { 'http:orchestration.shellSnapshot': { name: 'registered-fixture-name', kind: 'finite',
    canonicalOperation: 'orchestration.shellSnapshot', encodeInput: input => ({ input, operation: 'orchestration.shellSnapshot' }),
    decodeResult: result => result.structuredContent } });
  assert.equal((await transport.readHttp('shellSnapshot', {}, {})).snapshotSequence, 7);
  await assert.rejects(transport.readRpc('orchestration.getThreadFamily', {}, {}),
    { message: 'missing-canonical-tool-binding' });
});

test('read journey traverses all four callers and all three history views without harvesting tools', async () => {
  const calls = [];
  const reader = label => ({ shell: async () => ({ snapshotSequence: 7 }), archive: async () => ({}),
    family: async () => ({}), history: async (_id, _sequence, view) => { calls.push([label, view]); return {}; } });
  const manifest = { complete: true, computerId: 'c', environmentId: 'e', physicalSourceId: 'p',
    upstreamRevision, privacyRevision: 'fixture-policy',
    watermark: { generation: 'g', sequence: 7 }, threads: [{ threadId: 'retained', deleted: false }] };
  const descriptor = producer => ({ ...manifest, producer, snapshotSequence: 7, reader: reader(producer) });
  const source = descriptor('source');
  const targets = Object.fromEntries(readCallerSurfaces.map(s => [s, descriptor(s)]));
  const result = await runReadJourneys({ source, targets, manifest });
  assert.equal(result.status, 'read-observations-equal');
  assert.equal(calls.length, 15);
  targets.api.snapshotSequence = 8;
  assert.equal((await runReadJourneys({ source, targets, manifest })).status, 'blocked');
  targets.api = source;
  assert.equal((await runReadJourneys({ source, targets, manifest })).status, 'blocked');
});

test('read journey returns only fixed categories after an upstream personal error', async () => {
  const result = await runReadJourneys({ source: null, targets: {}, manifest: null });
  assert.equal(result.status, 'blocked');
  assert.equal(result.observations, 0);
});
