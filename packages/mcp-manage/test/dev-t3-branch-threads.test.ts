import assert from 'node:assert/strict'
import test from 'node:test'
import { DevT3Client } from '../src/dev-t3-client.js'

const AT = '2027-01-01T08:00:00.000Z'

type ThreadSpec = {
  id: string
  projectId?: string
  status?: 'idle' | 'running' | 'waiting' | 'completed'
  activeRunId?: string | null
  branch?: string | null
  worktreePath?: string | null
  parentThreadId?: string | null
  relationshipToParent?: string | null
  archived?: boolean
  settled?: boolean
  readOnly?: true
}

function makeClient(entries: ThreadSpec[], duplicateFirstId = false) {
  return new DevT3Client(async (tool, args) => {
    if (tool === 't3_thread_list') {
      assert.equal(args.settled, false)
      const rows = entries.map(e => ({
        threadId: e.id, title: 'Ticket', projectId: 'app',
        parentThreadId: e.parentThreadId ?? null,
        relationshipToParent: e.relationshipToParent ?? null,
      }))
      if (duplicateFirstId && rows[0]) rows.push(rows[0])
      return { isError: false, content: [], structuredContent: { projectId: 'app', nextCursor: null, threads: rows } }
    }
    const entry = entries.find(e => e.id === args.threadId)
    if (!entry) {
      return { isError: true, content: [], structuredContent: { code: 'thread_not_found', message: 'Gone' } }
    }
    return {
      isError: false,
      content: [],
      structuredContent: {
        thread: {
          threadId: entry.id, projectId: entry.projectId ?? 'app', title: 'Ticket',
          status: entry.status ?? 'running',
          activeRunId: entry.activeRunId ?? null,
          archived: Boolean(entry.archived), settled: Boolean(entry.settled), pendingRequestCount: 0,
          ...(entry.readOnly ? { readOnly: true } : {}),
          branch: entry.branch ?? null,
          worktreePath: entry.worktreePath ?? null,
          parentThreadId: entry.parentThreadId ?? null,
          relationshipToParent: entry.relationshipToParent ?? null,
          providerInstanceId: 'codex', model: 'gpt-6.3-astra', updatedAt: AT,
        },
        items: [], nextPosition: null, hasMore: false,
      },
    }
  }, async () => {})
}

test('branchThreads and findBranch ignore live shared-worktree delegated subagents of a matching live root',
  async () => {
    const branch = 'nessie/task/work'
    const wt = '/wt/parent'
    const observed: string[][] = []
    const busy = makeClient([
      { id: 'sub-1', status: 'running', branch, worktreePath: wt,
        parentThreadId: 'root', relationshipToParent: 'subagent' },
      { id: 'sub-2', status: 'running', branch, worktreePath: wt,
        parentThreadId: 'sub-1', relationshipToParent: 'subagent' },
      { id: 'root', status: 'waiting', branch, worktreePath: wt },
    ])

    const strict = await busy.branchThreads('app', branch, true, ids => observed.push(ids))
    assert.deepEqual(strict.map(p => p.thread.threadId), ['root'])
    assert.deepEqual(observed, [['root']])
    assert.equal((await busy.findBranch('app', branch))?.thread.threadId, 'root')

    // Idle subagent under an idle root is also excluded, including on a null-worktree project checkout.
    const idleNullWt = makeClient([
      { id: 'root', status: 'completed', branch, worktreePath: null },
      { id: 'sub', status: 'completed', branch, worktreePath: null,
        parentThreadId: 'root', relationshipToParent: 'subagent' },
    ])
    assert.deepEqual((await idleNullWt.branchThreads('app', branch, true)).map(p => p.thread.threadId), ['root'])
    assert.equal((await idleNullWt.findBranch('app', branch))?.thread.threadId, 'root')
  })

test('branchThreads fails closed on busy child under idle root, duplicates, orphans, forks, cycles, and shared roots',
  async () => {
    const branch = 'nessie/task/work'
    const wt = '/wt/shared'

    // 1. Busy subagent under an idle root must NOT be dropped (protects settlement/transfer callers).
    const busyChildIdleRoot = makeClient([
      { id: 'root', status: 'completed', activeRunId: null, branch, worktreePath: wt },
      { id: 'busy-sub', status: 'running', activeRunId: 'r1', branch, worktreePath: wt,
        parentThreadId: 'root', relationshipToParent: 'subagent' },
    ])
    await assert.rejects(busyChildIdleRoot.branchThreads('app', branch, true), { state: 'invalid_response' })
    assert.equal(await busyChildIdleRoot.findBranch('app', branch), null)

    // 2. Duplicate thread IDs across pages fail closed in strict mode (guards against pagination shifts).
    const duplicated = makeClient([{ id: 'root', status: 'running', branch, worktreePath: wt }], true)
    await assert.rejects(duplicated.branchThreads('app', branch, true), { state: 'invalid_response' })

    // 3. Orphan unsettled subagents (parent settled, archived, missing, or in another project) must surface.
    for (const entries of [
      [
        { id: 'parent', branch, worktreePath: wt, settled: true },
        { id: 'orphan', branch, worktreePath: wt, parentThreadId: 'parent', relationshipToParent: 'subagent' },
      ],
      [
        { id: 'parent', branch, worktreePath: wt, archived: true },
        { id: 'orphan', branch, worktreePath: wt, parentThreadId: 'parent', relationshipToParent: 'subagent' },
      ],
      [
        { id: 'orphan', branch, worktreePath: wt, parentThreadId: 'missing', relationshipToParent: 'subagent' },
      ],
      [
        { id: 'parent', projectId: 'other-proj', branch, worktreePath: wt },
        { id: 'orphan', branch, worktreePath: wt, parentThreadId: 'parent', relationshipToParent: 'subagent' },
      ],
    ] as ThreadSpec[][]) {
      const rows = await makeClient(entries).branchThreads('app', branch, true)
      assert.deepEqual(rows.map(p => p.thread.threadId), ['orphan'])
    }

    // 4. Parent cycles fail closed.
    const cyclic = makeClient([
      { id: 'a', branch, worktreePath: wt, parentThreadId: 'b', relationshipToParent: 'subagent' },
      { id: 'b', branch, worktreePath: wt, parentThreadId: 'a', relationshipToParent: 'subagent' },
    ])
    await assert.rejects(cyclic.branchThreads('app', branch, true), { state: 'invalid_response' })

    // 5. A fork sharing the parent's worktree is NOT a delegated subagent -> fails closed.
    const forked = makeClient([
      { id: 'root', branch, worktreePath: wt },
      { id: 'fork', branch, worktreePath: wt, parentThreadId: 'root', relationshipToParent: 'fork' },
    ])
    await assert.rejects(forked.branchThreads('app', branch, true), { state: 'invalid_response' })
    assert.equal(await forked.findBranch('app', branch), null)

    // 6. A subagent of a fork also fails closed.
    const subOfFork = makeClient([
      { id: 'root', branch, worktreePath: wt },
      { id: 'fork', branch, worktreePath: wt, parentThreadId: 'root', relationshipToParent: 'fork' },
      { id: 'sub-of-fork', branch, worktreePath: wt, parentThreadId: 'fork', relationshipToParent: 'subagent' },
    ])
    await assert.rejects(subOfFork.branchThreads('app', branch, true), { state: 'invalid_response' })

    // 7. A worktree-isolated subagent on the same branch is kept as an independent writer.
    const isolated = makeClient([
      { id: 'root', branch, worktreePath: wt },
      { id: 'iso-sub', branch, worktreePath: '/wt/other', parentThreadId: 'root', relationshipToParent: 'subagent' },
    ])
    const isoRows = await isolated.branchThreads('app', branch, true)
    assert.deepEqual(isoRows.map(p => p.thread.threadId).sort(), ['iso-sub', 'root'])
    assert.equal(await isolated.findBranch('app', branch), null)

    // 8. A writable subagent under a readOnly parent must NOT be ignored.
    const underReadOnly = makeClient([
      { id: 'ro-root', branch, worktreePath: wt, readOnly: true },
      { id: 'sub', branch, worktreePath: wt, parentThreadId: 'ro-root', relationshipToParent: 'subagent' },
    ]).branchThreads('app', branch, true)
    assert.deepEqual((await underReadOnly).map(p => p.thread.threadId).sort(), ['ro-root', 'sub'])

    // 9. Two distinct root threads sharing the same worktree still fail closed with invalid_response.
    const twoRoots = makeClient([
      { id: 'root-a', branch, worktreePath: wt },
      { id: 'root-b', branch: 'nessie/other/work', worktreePath: wt },
    ])
    await assert.rejects(twoRoots.branchThreads('app', branch, true), { state: 'invalid_response' })
  })
