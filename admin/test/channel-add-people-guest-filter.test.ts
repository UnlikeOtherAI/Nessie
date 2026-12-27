import assert from 'node:assert/strict'
import test from 'node:test'
import { parseProjectId, parseUserId } from '@nessie/schemas'

import { filterChannelAddCandidates } from '../src/components/features/channels/details/channel-add-candidates.js'
import type { UserRecord } from '../src/lib/api-client.js'

const ADMIN_ID = parseUserId('11000000-0000-4000-8000-000000000001')
const MEMBER_ID = parseUserId('11000000-0000-4000-8000-000000000002')
const GUEST_IN_PROJECT_ID = parseUserId('11000000-0000-4000-8000-000000000003')
const GUEST_OUTSIDE_ID = parseUserId('11000000-0000-4000-8000-000000000004')
const PROJECT_ID = parseProjectId('22000000-0000-4000-8000-000000000001')
const ROOT_PROJECT_ID = parseProjectId('22000000-0000-4000-8000-000000000002')

const makeUser = (id: UserRecord['id'], displayName: string, guest = false): UserRecord => ({
  channelIds: [],
  createdAt: '2026-12-20T00:00:00.000Z',
  displayName,
  email: `${displayName.toLowerCase().replace(/\s+/g, '.')}@example.test`,
  ...(guest ? { guest: true } : {}),
  id,
  role: 'member',
  updatedAt: '2026-12-20T00:00:00.000Z',
})

const users: UserRecord[] = [
  makeUser(ADMIN_ID, 'Admin'),
  makeUser(MEMBER_ID, 'Member'),
  makeUser(GUEST_IN_PROJECT_ID, 'Sales Guest', true),
  makeUser(GUEST_OUTSIDE_ID, 'Other Guest', true),
]

test('neither an inactive person nor an inactive project guest can be added', () => {
  const deactivatedAt = '2026-12-27T00:00:00.000Z'
  const candidates = filterChannelAddCandidates(users.map((user) => ({ ...user, deactivatedAt })), {
    channel: { projectId: PROJECT_ID, scope: 'project' },
    currentUserId: ADMIN_ID,
    projectMemberIds: new Set([GUEST_IN_PROJECT_ID]),
  })
  assert.deepEqual(candidates, [])
})

test('standalone channels never offer guests in Add people', () => {
  const candidates = filterChannelAddCandidates(users, {
    channel: { projectId: ROOT_PROJECT_ID, scope: 'standalone' },
    currentUserId: ADMIN_ID,
    projectMemberIds: new Set([GUEST_IN_PROJECT_ID]),
  })

  assert.deepEqual(candidates.map((user) => user.id), [MEMBER_ID])
})

test('project channels offer only guests who belong to that project, and hide guests while loading', () => {
  const whileLoading = filterChannelAddCandidates(users, {
    channel: { projectId: PROJECT_ID, scope: 'project' },
    currentUserId: ADMIN_ID,
    projectMemberIds: null,
  })
  assert.deepEqual(whileLoading.map((user) => user.id), [MEMBER_ID])

  const loaded = filterChannelAddCandidates(users, {
    channel: { projectId: PROJECT_ID, scope: 'project' },
    currentUserId: ADMIN_ID,
    projectMemberIds: new Set([ADMIN_ID, GUEST_IN_PROJECT_ID]),
  })
  assert.deepEqual(loaded.map((user) => user.id), [MEMBER_ID, GUEST_IN_PROJECT_ID])
})
