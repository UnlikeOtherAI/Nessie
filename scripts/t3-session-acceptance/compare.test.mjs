import test from 'node:test';
import assert from 'node:assert/strict';
import { compareObservations, requiredSurfaces, upstreamRevision } from './compare.mjs';
import { createInventoryProbe } from './inventory.mjs';
import { spawnSync } from 'node:child_process';

function pair() {
  const source = {
    producer: 'original', upstreamRevision, privacyRevision: 'qualified-test-policy',
    machines: [{
      computerId: 'computer', environmentId: 'environment', physicalSourceId: 'physical',
      complete: true, watermark: { generation: 'generation', sequence: 123 },
      surfaces: Object.fromEntries(requiredSurfaces.map((name) => [name, {
        complete: true, nextCursor: null, contract: `original:${name}`, selection: { project: null },
        rows: ['same-title-a', 'same-title-b'].map((id) => ({
          identity: ['environment', id, name], value: {
            title: 'equal names', content: 'Příliš žluťoučký kůň',
            aliases: [{ provider: 'codex', account: 'one', nativeId: id }],
            inheritedFrom: null, attachmentRefs: [], pending: [], deleted: false,
          },
        })),
      }])),
    }],
  };
  return [source, { ...structuredClone(source), producer: 'nessie' }];
}
test('equal independent observations retain order and opaque identities', () => {
  assert.equal(compareObservations(...pair()).status, 'observations-equal');
});
for (const surface of requiredSurfaces) {
  for (const [kind, mutate] of [
    ['omission', (s) => s.rows.pop()],
    ['duplicate', (s) => s.rows.push(structuredClone(s.rows[0]))],
    ['order', (s) => s.rows.reverse()],
    ['extra-or-stale', (s) => s.rows.push({ identity: ['environment', 'stale', surface], value: {} })],
    ['content', (s) => { s.rows[0].value.content += '!'; }],
  ]) {
    test(`${surface}: detects ${kind} without printing identities`, () => {
      const [source, target] = pair();
      mutate(target.machines[0].surfaces[surface]);
      const result = compareObservations(source, target);
      assert.equal(result.status, 'different');
      assert.ok(result.mismatches[`${surface}-${kind}`]);
      assert.ok(!JSON.stringify(result).includes('same-title'));
    });
  }
}
for (const field of ['aliases', 'inheritedFrom', 'attachmentRefs', 'pending', 'deleted']) {
  test(`detects changed ${field}`, () => {
    const [source, target] = pair();
    target.machines[0].surfaces.transcript.rows[0].value[field] = 'changed';
    assert.ok(compareObservations(source, target).mismatches['transcript-content']);
  });
}
test('wrong-machine records and cloned physical sources are not equal', () => {
  const [source, target] = pair();
  target.machines[0].physicalSourceId = 'clone';
  const result = compareObservations(source, target);
  assert.equal(result.mismatches['wrong-machine'], 1);
  assert.equal(result.mismatches['missing-machine'], 1);
});
test('wrong environment within a row is rejected', () => {
  const [source, target] = pair();
  target.machines[0].surfaces.retained.rows[0].identity[0] = 'other-machine';
  assert.ok(compareObservations(source, target).mismatches['wrong-machine-or-invalid-row-identity']);
});
for (const [name, mutate] of [
  ['missing interface', (t) => { delete t.machines[0].surfaces.archived; }],
  ['missing admission coverage', (t) => { t.machines[0].complete = false; }],
  ['different watermark', (t) => { t.machines[0].watermark.sequence++; }],
  ['incomplete page', (t) => { t.machines[0].surfaces.transcript.nextCursor = 10; }],
  ['different filter', (t) => { t.machines[0].surfaces.filters.selection.project = 'filtered'; }],
  ['same producer', (t) => { t.producer = 'original'; }],
  ['wrong revision', (t) => { t.upstreamRevision = '0.1.7'; }],
  ['different privacy policy', (t) => { t.privacyRevision = 'unqualified'; }],
]) {
  test(`blocks ${name}`, () => {
    const [source, target] = pair();
    mutate(target);
    assert.equal(compareObservations(source, target).status, 'blocked');
  });
}
test('absent target is a blocker, not an empty catalog', () => {
  assert.equal(compareObservations(pair()[0], null).status, 'blocked');
});

function transport(pages) {
  let reads = 0;
  return async (name, args) => {
    assert.ok(['t3_environment_read', 't3_thread_list'].includes(name));
    if (name === 't3_environment_read') return { structuredContent: { environmentId: 'e', serverVersion: 'test' } };
    assert.equal(args.allProjects, true);
    assert.equal(args.includeSubagents, true);
    return { structuredContent: pages[reads++ % pages.length] };
  };
}
const row = (id) => ({ threadId: id, parentThreadId: null, settled: false });
const page = (rows, nextCursor = null, total = rows.length) => ({ threads: rows, nextCursor, total });
test('baseline exhausts every page twice in source order', async () => {
  const probe = createInventoryProbe(transport([page([row('z')], 1, 2), page([row('a')], null, 2)]));
  const result = await probe('e');
  assert.deepEqual(result.rows.map((r) => r.threadId), ['z', 'a']);
  assert.equal(result.summary.pages, 2);
  assert.equal(result.summary.completeRetainedCoverage, false);
});
for (const [name, pages, error] of [
  ['nonadvancing cursor', [page([row('a')], 0, 2)], 'source-cursor'],
  ['skipped cursor', [page([row('a')], 2, 2)], 'source-cursor'],
  ['duplicate pages', [page([row('a')], 1, 2), page([row('a')], null, 2)], 'source-duplicate'],
  ['omitted final page', [page([row('a')], null, 2)], 'source-coverage'],
  ['live changes', [page([row('a')]), page([row('b')])], 'source-changing'],
]) {
  test(`baseline blocks ${name}`, async () => {
    await assert.rejects(createInventoryProbe(transport(pages))('e'), { message: error });
  });
}
test('baseline enforces page and byte bounds', async () => {
  const pages = [page([row('a')], 1, 2), page([row('b')], null, 2)];
  await assert.rejects(createInventoryProbe(transport(pages))('e', { maxPages: 1 }), { message: 'source-page-bound' });
  await assert.rejects(createInventoryProbe(transport(pages))('e', { maxBytes: 1 }), { message: 'source-byte-bound' });
});
test('baseline rejects environment substitution', async () => {
  await assert.rejects(createInventoryProbe(transport([]))('wrong'), { message: 'wrong-machine' });
});
test('baseline recovers from a live change within the retry bound', async () => {
  const probe = createInventoryProbe(transport([
    page([row('a')]), page([row('b')]), page([row('b')]), page([row('b')]),
  ]));
  assert.equal((await probe('e')).summary.attempts, 2);
});
test('CLI missing target exits blocked without exposing exception details', () => {
  const result = spawnSync(process.execPath, ['--max-old-space-size=128',
    'scripts/t3-session-acceptance/run.mjs'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  assert.equal(result.status, 2);
  assert.deepEqual(JSON.parse(result.stdout).blockers, ['missing-producer']);
});
