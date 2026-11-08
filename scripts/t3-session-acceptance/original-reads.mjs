import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createReadBudget, requireObservation as need } from './bounds.mjs';

// Resolve only this worktree's normal package. No source checkout execution,
// generated-output borrowing, alternate engine, or implicit dependency install.
export async function loadOriginalCodecs() {
  const require = createRequire(new URL('../../executor/package.json', import.meta.url));
  const contractsPath = require.resolve('@nessie/t3-session-source/contracts');
  const [contracts, Schema] = await Promise.all([
    import(pathToFileURL(contractsPath).href),
    import(pathToFileURL(createRequire(contractsPath).resolve('effect/Schema')).href),
  ]);
  return {
    decode(name, value) {
      need(Object.hasOwn(contracts, name), 'missing-original-codec');
      return Schema.decodeUnknownSync(contracts[name])(value);
    },
  };
}

// readHttp/readRpc are the already admitted transport's encoded-result methods.
// They own identity, privacy, credential and target admission. This adapter never
// opens an endpoint, grants a scope or asserts that a supplied callback is trusted.
export function createOriginalReadAdapter({ readHttp, readRpc, codecs }, options) {
  const budget = createReadBudget(options);
  const headers = { 'x-t3-orchestration-protocol': '2' };
  async function http(endpoint, params, query, schema) {
    const raw = await budget.read(bounds => readHttp(endpoint, { params, query, headers }, bounds));
    return codecs.decode(schema, raw);
  }
  async function rpc(method, input, schema) {
    const raw = await budget.read(bounds => readRpc(method, input, bounds));
    return codecs.decode(schema, raw);
  }
  function atSequence(value, sequence) {
    need(value.snapshotSequence === sequence, 'different-source-watermarks');
    return value;
  }
  return {
    shell: () => http('shellSnapshot', undefined, {
      omitIdleSubagents: 'false', omitOlderSettled: 'false',
    }, 'OrchestrationV2ShellSnapshot'),
    async archive(sequence) {
      return atSequence(await rpc('orchestration.getArchivedShellSnapshot', {},
        'OrchestrationV2ArchivedShellSnapshot'), sequence);
    },
    async family(threadId, sequence) {
      return atSequence(await rpc('orchestration.getThreadFamily', { threadId },
        'OrchestrationV2ThreadFamily'), sequence);
    },
    async olderSettled(before, sequence, projectIds) {
      const pages = [];
      const seen = new Set();
      let cursor = before;
      for (;;) {
        const page = atSequence(await rpc('orchestration.getOlderSettledThreads', {
          before: cursor, limit: 50, ...(projectIds === undefined ? {} : { projectIds }),
        }, 'OrchestrationV2OlderSettledThreadsPage'), sequence);
        for (const row of page.threads) {
          need(!seen.has(row.id), 'duplicate-settled-row');
          seen.add(row.id);
        }
        pages.push(page);
        if (page.threads.length < 50) return pages;
        const last = page.threads.at(-1);
        need(typeof last.settledAt === 'string', 'invalid-settled-cursor');
        cursor = { settledAt: last.settledAt, threadId: last.id };
      }
    },
    async history(threadId, sequence, view = 'activity') {
      need(['activity', 'conversation', 'work'].includes(view), 'invalid-history-view');
      const snapshot = atSequence(await http('threadBoundedSnapshot', { threadId }, {
        deferWork: 'false', compactTurnItems: 'false', dedupeBodies: 'false', compactIds: 'false',
      }, 'OrchestrationV2ThreadBoundedSnapshot'), sequence);
      need(snapshot.projection.thread.id === threadId, 'wrong-history-thread');
      need(!snapshot.turnItemsOmitLocalVisible, 'unexpected-compact-projection');
      const pages = [];
      const cursors = new Set();
      let cursor = snapshot.historyCursor;
      let more = snapshot.hasMoreHistory;
      for (;;) {
        need(more === (cursor !== null), 'incomplete-history-cursor');
        if (cursor === null) return { snapshot, pages };
        need(!cursors.has(cursor), 'nonadvancing-history-cursor');
        cursors.add(cursor);
        const page = atSequence(await http('threadHistoryPage', { threadId }, {
          cursor, view, deferWork: 'false', compactIds: 'false',
        }, 'OrchestrationV2ThreadHistoryPage'), sequence);
        // Preserve exact pages, original provenance and page-local positions.
        // Do not concatenate/reindex them into a replacement client projection.
        pages.push(page);
        cursor = page.nextCursor;
        more = page.hasMoreHistory;
      }
    },
  };
}

// Uses real admitted retained wrappers, not the raw journal/SQLite. This local
// read adapter is a target-side engine probe only, never an independent baseline
// or evidence that the server gateway and UI have published this capture.
export async function createRetainedReadAdapter({ ports, manifest, admittedRootKey, generation }, options) {
  const reads = await import('../../executor/dist/t3-session/import/reads.js');
  const require = createRequire(new URL('../../executor/package.json', import.meta.url));
  const { ThreadStream } = await import(pathToFileURL(require.resolve('@nessie/t3-session-source/engine')).href);
  const budget = createReadBudget(options);
  const args = [ports, manifest, admittedRootKey, generation];
  return {
    projection: threadId => budget.read(() => reads.readRetainedProjection(...args, threadId)),
    snapshot: threadId => budget.read(async () => ThreadStream.buildBoundedThreadStreamSnapshot(
      await reads.readRetainedSnapshotWindow(...args, threadId, {}))),
    historyPage: (threadId, cursor) => budget.read(() => reads.readRetainedHistoryPage(...args, threadId, cursor)),
  };
}
