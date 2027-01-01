import assert from 'node:assert/strict'
import test from 'node:test'
import { DevT3Client } from '../src/dev-t3-client.js'

const AT = '2027-01-01T08:00:00.000Z'

type ThreadSpec = {
  id: string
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
          threadId: entry.id, projectId: 'app', title: 'Ticket', status: 'running',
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

test('branchThreads and findBranch ignore live shared-worktree delegated subagents of a live root', async () => {
  const branch = 'nessie/task/work'
  const wt = '/wt/parent'
  const observed: string[][] = []
  const client = makeClient([
    { id: 'sub-1', branch, worktreePath: wt, parentThreadId: 'root', relationshipToParent: 'subagent' },
    { id: 'sub-2', branch, worktreePath: wt, parentThreadId: 'sub-1', relationshipToParent: 'subagent' },
    { id: 'root', branch, worktreePath: wt },
  ], true)

  const strict = await client.branchThreads('app', branch, true, ids => observed.push(ids))
  assert.deepEqual(strict.map(p => p.thread.threadId), ['root'])
  assert.deepEqual(observed, [['root']])

  const found = await client.findBranch('app', branch)
  assert.equal(found?.thread.threadId, 'root')
})

test('branchThreads fails closed on orphans, forks, isolated subagents, readOnly parents, and shared roots',
  async () => {
  const branch = 'nessie/task/work'
  const wt = '/wt/shared'

  // 1. Orphan unsettled subagent whose parent is settled/archived/missing must still surface.
  const orphan = await makeClient([
    { id: 'parent', branch, worktreePath: wt, settled: true },
    { id: 'orphan-sub', branch, worktreePath: wt, parentThreadId: 'parent', relationshipToParent: 'subagent' },
  ]).branchThreads('app', branch, true)
  assert.deepEqual(orphan.map(p => p.thread.threadId), ['orphan-sub'])

  // 2. A fork sharing the parent's worktree is NOT a delegated subagent -> fails closed.
  const forked = makeClient([
    { id: 'root', branch, worktreePath: wt },
    { id: 'fork', branch, worktreePath: wt, parentThreadId: 'root', relationshipToParent: 'fork' },
  ])
  await assert.rejects(forked.branchThreads('app', branch, true), { state: 'invalid_response' })
  assert.equal(await forked.findBranch('app', branch), null)

  // 3. A subagent of a fork also fails closed.
  const subOfFork = makeClient([
    { id: 'root', branch, worktreePath: wt },
    { id: 'fork', branch, worktreePath: wt, parentThreadId: 'root', relationshipToParent: 'fork' },
    { id: 'sub-of-fork', branch, worktreePath: wt, parentThreadId: 'fork', relationshipToParent: 'subagent' },
  ])
  await assert.rejects(subOfFork.branchThreads('app', branch, true), { state: 'invalid_response' })

  // 4. A worktree-isolated subagent on the same branch is kept as an independent writer.
  const isolated = makeClient([
    { id: 'root', branch, worktreePath: wt },
    { id: 'iso-sub', branch, worktreePath: '/wt/other', parentThreadId: 'root', relationshipToParent: 'subagent' },
  ])
  const isoRows = await isolated.branchThreads('app', branch, true)
  assert.deepEqual(isoRows.map(p => p.thread.threadId).sort(), ['iso-sub', 'root'])
  assert.equal(await isolated.findBranch('app', branch), null)

  // 5. A writable subagent under a readOnly parent must NOT be ignored.
  const underReadOnly = await makeClient([
    { id: 'ro-root', branch, worktreePath: wt, readOnly: true },
    { id: 'sub', branch, worktreePath: wt, parentThreadId: 'ro-root', relationshipToParent: 'subagent' },
  ]).branchThreads('app', branch, true)
  assert.deepEqual(underReadOnly.map(p => p.thread.threadId).sort(), ['ro-root', 'sub'])

  // 6. Two distinct root threads sharing the same worktree still fail closed with invalid_response.
  const twoRoots = makeClient([
    { id: 'root-a', branch, worktreePath: wt },
    { id: 'root-b', branch: 'nessie/other/work', worktreePath: wt },
  ])
  await assert.rejects(twoRoots.branchThreads('app', branch, true), { state: 'invalid_response' })
})
