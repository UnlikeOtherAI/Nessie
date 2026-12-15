import test from 'node:test';
import assert from 'node:assert/strict';
import { loadOriginalCodecs, createOriginalReadAdapter } from './original-reads.mjs';

// Separate gate: requires this worktree's normal built package. These are actual
// original codec checks with synthetic input, never live or authority evidence.
test('original package decodes complete archive and family snapshots through the adapter', async () => {
  const codecs = await loadOriginalCodecs();
  const read = createOriginalReadAdapter({ codecs, readHttp: () => assert.fail(),
    readRpc: async method => method === 'orchestration.getArchivedShellSnapshot'
      ? { schemaVersion: 2, snapshotSequence: 7, projects: [], threads: [] }
      : { snapshotSequence: 7, threads: [] } });
  assert.equal((await read.archive(7)).snapshotSequence, 7);
  assert.deepEqual((await read.family('opaque:/č', 7)).threads, []);
});

test('original history codec rejects invalid cursor and expands its real output shape', async () => {
  const codecs = await loadOriginalCodecs();
  const page = { snapshotSequence: 7, items: [], nextCursor: null, hasMoreHistory: false };
  assert.deepEqual(codecs.decode('OrchestrationV2ThreadHistoryPage', page), page);
  assert.throws(() => codecs.decode('OrchestrationV2ThreadHistoryPage', { ...page, nextCursor: 123 }));
});

test('original shell codec rejects false snapshot identity types', async () => {
  const codecs = await loadOriginalCodecs();
  const shell = { schemaVersion: 2, snapshotSequence: 7, projects: [], threads: [], archivedThreads: [] };
  assert.equal(codecs.decode('OrchestrationV2ShellSnapshot', shell).snapshotSequence, 7);
  assert.throws(() => codecs.decode('OrchestrationV2ShellSnapshot', { ...shell, snapshotSequence: '7' }));
});
