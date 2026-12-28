import test from 'node:test'
import assert from 'node:assert/strict'
import { DevT3Client } from '../src/dev-t3-client.js'
import { observeDevThread } from '../src/dev-thread-log.js'

test('a read without a group never clears the last group decision', async () => {
  const at = new Date().toISOString()
  const read = async (group?: { id: string; name: string }, snoozed = false) => new DevT3Client(async () => ({
    isError: false, content: [], structuredContent: { thread: { threadId: 'ticket', projectId: 'app', title: 'Build', status: 'idle',
      archived: false, settled: false, snoozed, pendingRequestCount: 0, providerInstanceId: 'codex', model: 'model',
      updatedAt: at, ...(group ? { group } : {}) }, items: [], nextPosition: null, hasMore: false } }),
  async () => {}).read('ticket', { limit: 1 })
  const group = { id: 'shop', name: 'Shop' }
  const groupState = { choice: 'grouped', group, project: true }
  const link = { remoteProjectId: 'app', groupState }
  assert.equal(observeDevThread(link, await read()).groupState, undefined)
  const renamed = { ...group, name: 'Web shop' }
  assert.deepEqual(observeDevThread(link, await read(renamed)).groupState,
    { choice: 'grouped', group: renamed, project: true })
  const other = { id: 'release', name: 'Release' }
  assert.deepEqual(observeDevThread(link, await read(other)).groupState,
    { choice: 'grouped', group: other })
  // Asked for while it was awake, and asleep in the group: joining did that. Awake again, there is nothing left to do.
  const asked = { ...link, groupState: { choice: 'wanted', group, project: true, asked: true } }
  const wake = { ...groupState, wake: true }
  assert.deepEqual(observeDevThread(asked, await read(group, true)).groupState, wake)
  assert.deepEqual(observeDevThread({ ...link, groupState: wake }, await read(group, true)).groupState, wake)
  assert.deepEqual(observeDevThread({ ...link, groupState: wake }, await read(group)).groupState, groupState)
  const refused = { ...wake, checkedAt: at }
  assert.deepEqual(observeDevThread({ ...link, groupState: refused }, await read(group, true)).groupState, refused)
  // A session that was asleep already, or only wanted its group back after a move, was snoozed by somebody.
  assert.deepEqual(observeDevThread(link, await read(group, true)).groupState, groupState)
  const moved = { ...link, groupState: { choice: 'wanted', group, project: true } }
  assert.deepEqual(observeDevThread(moved, await read(group, true)).groupState, groupState)
})
