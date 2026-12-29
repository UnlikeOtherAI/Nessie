import assert from 'node:assert/strict'
import test from 'node:test'
import { DevT3Client } from '../src/dev-t3-client.js'

test('directory pages recover only exact, previously visible delegations on the same parent', async () => {
  const parent = { projectId: 'demo', threadId: 'mine', latestRunId: 'new', archived: false,
    settled: false, pendingRequestCount: 0 }
  const child = (name: string) => 'thread:delegated-task:' + name
  const rows = ['known', 'visible', 'private', 'gone', 'other', 'inherited', 'later'].map(name => ({
    projectId: 'demo', threadId: child(name), parentThreadId: 'mine', relationshipToParent: 'subagent',
  }))
  rows.unshift({ ...rows[0]!, parentThreadId: 'elsewhere' }, { ...rows[1]!, relationshipToParent: 'fork' })
  const reads: string[] = []
  const client = new DevT3Client(async (name, args) => {
    if (name === 't3_thread_list') {
      assert.equal(args.settled, undefined)
      assert.equal(args.includeSubagents, true)
      return { isError: false, content: [], structuredContent: { projectId: 'demo', threads: rows.slice(Number(args.cursor)),
        nextCursor: null } }
    }
    assert.equal(name, 't3_thread_read')
    assert.equal(args.threadId, parent.threadId)
    const key = String(args.itemId).split(':').at(-1)!
    reads.push(key)
    if (key === 'gone') throw new Error('unavailable')
    return { isError: false, content: [], structuredContent: { thread: parent, hasMore: false, items: [{
      type: 'subagent', status: 'completed', itemId: args.itemId, subagentId: 'node:delegated-task:' + key,
      sourceThreadId: key === 'other' ? 'someone-else' : 'mine',
      visibility: key === 'inherited' ? 'inherited' : 'local', runId: key === 'private' ? 'hidden' : 'old',
    }] } }
  }, async () => {})
  const scan = (cursor: number) => client.priorTicketChildren(parent, cursor, new Set(['old', 'new']),
    async () => new Set([child('known')]))
  const first = await scan(0)
  assert.deepEqual(first.children, [child('visible')])
  assert.deepEqual(reads, ['visible', 'private', 'gone', 'other'])
  assert.equal(first.next, 7)
  assert.deepEqual(await scan(first.next!), { children: [child('later')], next: null })
  assert.deepEqual(reads.slice(4), ['inherited', 'later'])
})

test('ticket transfer history includes settled roots and refuses a partial directory', async () => {
  const cursors: number[] = []
  let total = 53
  const client = new DevT3Client(async (tool, args) => {
    assert.equal(tool, 't3_thread_list')
    assert.equal(args.projectId, 'demo')
    assert.equal(args.includeSubagents, false)
    assert.equal('settled' in args, false)
    const cursor = Number(args.cursor)
    cursors.push(cursor)
    const count = Math.min(total - cursor, Number(args.limit))
    const threads = Array.from({ length: count }, (_, i) => ({
      threadId: 'root-' + (cursor + i), projectId: 'demo', title: 'Transferred ticket',
    }))
    return { isError: false, content: [], structuredContent: {
      projectId: 'demo', nextCursor: cursor + count < total ? cursor + count : null, threads,
    } }
  }, async () => {})
  assert.deepEqual(await client.listedThreadIds('demo', 'all-roots'),
    Array.from({ length: total }, (_, i) => 'root-' + i))
  assert.deepEqual(cursors, [0, 50])
  total = 2001
  cursors.length = 0
  await assert.rejects(client.listedThreadIds('demo', 'all-roots'), { state: 'invalid_response' })
  assert.equal(cursors.length, 40)
  assert.equal(cursors.at(-1), 1950)
})
