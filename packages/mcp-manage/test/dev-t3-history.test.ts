import assert from 'node:assert/strict'
import test from 'node:test'
import { DevT3Client, DevT3Error } from '../src/dev-t3-client.js'

const at = '2026-12-29T03:58:23.000Z'

function fixture(bad?: 'thread' | 'project' | 'overlap' | 'stall' | 'skip' | 'reorder') {
  const cursors: unknown[] = []
  const client = new DevT3Client(async (name, args) => {
    assert.equal(name, 't3_thread_read')
    assert.ok(!('untilRunId' in args))
    assert.ok(!('afterPosition' in args))
    cursors.push(args.beforePosition)
    const initial = args.beforePosition === undefined
    const end = initial ? 9 : Number(args.beforePosition)
    const first = end - 2
    const thread = { threadId: !initial && bad === 'thread' ? 'other' : 'writer',
      projectId: !initial && bad === 'project' ? 'other' : 'project', title: 'Writer', status: 'running',
      archived: false, settled: false, pendingRequestCount: 0, providerInstanceId: 'codex', model: 'fixture',
      latestRunId: initial ? 'queued' : 'earlier', activeRunId: 'live', updatedAt: at }
    const items = [first, !initial && bad === 'overlap' ? end : first + 1].map(position => ({
      sourceThreadId: 'writer', visibility: position === 6 ? 'inherited' : 'local',
      runId: position <= 4 || position === 6 ? 'recorded' : 'live', itemId: String(position), position,
      type: 'notification', status: 'completed', title: null, text: null, textTruncated: false, updatedAt: at,
    }))
    if (!initial && bad === 'reorder') items.reverse()
    return { isError: false, content: [], structuredContent: {
      thread, items, hasMore: !initial, nextPosition: end - 1,
      earlierPosition: initial && bad === 'skip' ? first - 1
        : !initial && bad === 'stall' ? end : first > 1 ? items[0]!.position : null,
    } }
  }, async () => {})
  return { client, cursors }
}

test('a truncated newest page reaches the last local turn and retains the newest header', async () => {
  const { client, cursors } = fixture()
  const page = await client.read('writer', { limit: 1000, beforePosition: Number.MAX_SAFE_INTEGER,
    untilRunId: 'recorded' })
  assert.deepEqual(cursors, [undefined, 7, 5])
  assert.equal(page.thread.latestRunId, 'queued')
  assert.deepEqual(page.items.map(item => item.position), [3, 4, 5, 7, 8])
  assert.equal(page.earlierPosition, 3)
  assert.equal(page.nextPosition, 8)
})

test('the display cursor excludes later and inherited rows and bounds the read', async () => {
  const { client, cursors } = fixture()
  const page = await client.read('writer', { limit: 3, beforePosition: 7 })
  assert.deepEqual(cursors, [undefined, 7, 5])
  assert.deepEqual(page.items.map(item => item.position), [4, 5])
  assert.equal(page.earlierPosition, 4)
  assert.equal(page.nextPosition, 6)
})

test('a different source or a cursor that does not go back cannot establish turn history', async () => {
  for (const bad of ['thread', 'project', 'overlap', 'stall', 'skip', 'reorder'] as const) {
    const { client } = fixture(bad)
    await assert.rejects(client.read('writer', { limit: 1000, beforePosition: Number.MAX_SAFE_INTEGER }),
      (e: unknown) => e instanceof DevT3Error && e.state === 'invalid_response')
  }
})
