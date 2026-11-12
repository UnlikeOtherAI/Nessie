import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import assert from 'node:assert/strict';
import { upstreamRevision } from './compare.mjs';

// Read a committed original module, not the checkout's possibly newer working copy.
// Its only imports are types: Node erases them without installing or compiling a graph.
try {
  const repository = process.argv[2];
  if (!repository) throw new Error('missing-reference');
  const path = 'packages/client-runtime/src/state/threadSort.ts';
  const source = execFileSync('git', ['-C', repository, 'show', `${upstreamRevision}:${path}`], {
    encoding: 'utf8', timeout: 10000, maxBuffer: 256 * 1024, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const module = await import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source)).toString('base64')}`);
  const rows = ['z', 'a'].map((id) => ({ id, environmentId: 'e', createdAt: '2026-01-01',
    updatedAt: '2026-01-01', settledAt: '2026-01-01', latestRun: null, latestUserMessageAt: null }));
  const ids = (items) => items.map((item) => item.id);
  assert.deepEqual(ids(module.sortSettledThreads(rows)), ['a', 'z']);
  assert.deepEqual(ids(module.sortThreads(rows, 'created_at')), ['z', 'a']);
  assert.deepEqual(ids(module.sortActiveThreadsByOrderKey([
    { ...rows[0], activeOrderKey: 'b' }, rows[1],
  ])), ['a', 'z']);
  assert.deepEqual(ids(module.sortPinnedThreadsByOrderKey([
    { ...rows[0], pinOrderKey: 'b' }, rows[1],
  ])), ['z', 'a']);
  const unicode = ['\uE000', '\u{10000}'].map((id) => ({ ...rows[0], id }));
  const client = ids(module.sortSettledThreads(unicode));
  const utf8 = unicode.map((r) => r.id).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  assert.notDeepEqual(client, utf8);
  console.log(JSON.stringify({ status: 'source-only-checks-passed', checks: 5, upstreamRevision,
    path, sha256: createHash('sha256').update(source).digest('hex'),
    unicodeFrontierDisagreement: true, liveParity: 'unclaimed' }));
} catch {
  console.log(JSON.stringify({ status: 'blocked', blockers: ['original-source-check-failed'] }));
  process.exitCode = 2;
}
