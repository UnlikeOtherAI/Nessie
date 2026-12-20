import assert from 'node:assert/strict'
import test from 'node:test'
import { parseChannelId, parseUserId } from '@nessie/schemas'
import type { UserRecord } from '../src/lib/api-client.js'
import { addUserChannelMembership } from '../src/facades/channels/channel-cache.js'

const makeUser = (id: string, channelIds: string[]): UserRecord => ({
  id: parseUserId(id),
  email: `${id}@example.com`,
  displayName: id,
  role: 'member',
  channelIds: channelIds.map(parseChannelId),
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
})

const USER_A = '10000000-0000-4000-8000-000000000001'
const USER_B = '10000000-0000-4000-8000-000000000002'
const CH_EXISTING = parseChannelId('20000000-0000-4000-8000-000000000001')
const CH_CREATED = parseChannelId('20000000-0000-4000-8000-000000000002')

test('addUserChannelMembership appends a new channel to only the target user without duplicates', () => {
  const users = [makeUser(USER_A, [CH_EXISTING]), makeUser(USER_B, [])]

  const updated = addUserChannelMembership(users, USER_A, CH_CREATED)
  assert.ok(updated)
  assert.deepEqual(updated[0].channelIds, [CH_EXISTING, CH_CREATED])
  assert.deepEqual(updated[1].channelIds, [])

  // Idempotent when membership is already present.
  const again = addUserChannelMembership(updated, USER_A, CH_CREATED)
  assert.ok(again)
  assert.equal(again[0], updated[0])
})

test('addUserChannelMembership leaves cache untouched when users or userId is absent', () => {
  const users = [makeUser(USER_A, [])]
  assert.equal(addUserChannelMembership(undefined, USER_A, CH_CREATED), undefined)
  assert.equal(addUserChannelMembership(users, undefined, CH_CREATED), users)
})
