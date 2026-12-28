import test from 'node:test'
import assert from 'node:assert/strict'
import { DevT3Client } from '../src/dev-t3-client.js'
import { observeDevThread } from '../src/dev-thread-log.js'

test('a read without a group never clears the last group decision', async () => {
  const at = new Date().toISOString()
  const read = async (group?: { id: string; name: string }) => new DevT3Client(async () => ({ isError: false,
    content: [], structuredContent: { thread: { threadId: 'ticket', projectId: 'app', title: 'Build', status: 'idle',
      archived: false, settled: false, pendingRequestCount: 0, providerInstanceId: 'codex', model: 'model',
      updatedAt: at, ...(group ? { group } : {}) }, items: [], nextPosition: null, hasMore: false } }),
  async () => {}).read('ticket', { limit: 1 })
  const group = { id: 'shop', name: 'Shop' }
  const groupState = { choice: 'grouped', threadId: 'earlier', group, project: true }
  const link = { remoteProjectId: 'app', groupState }
  assert.equal(observeDevThread(link, await read()).groupState, undefined)
  const renamed = { ...group, name: 'Web shop' }
  assert.deepEqual(observeDevThread(link, await read(renamed)).groupState,
    { choice: 'grouped', threadId: 'ticket', group: renamed, project: true })
  const other = { id: 'release', name: 'Release' }
  assert.deepEqual(observeDevThread(link, await read(other)).groupState,
    { choice: 'grouped', threadId: 'ticket', group: other })
})
