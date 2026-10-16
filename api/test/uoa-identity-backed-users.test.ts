import assert from 'node:assert/strict'
import test from 'node:test'
import { listLiveTeamPeopleWithNames } from '@nessie/team-admin'

import { listUoaUsersForTeam } from '../src/services/users.js'

const organizationId = '11111111-1111-4111-8111-111111111111'
const teamId = '22222222-2222-4222-8222-222222222222'
const userId = '33333333-3333-4333-8333-333333333333'
const channelId = '44444444-4444-4444-8444-444444444444'
const identity = { organizationId: 'uoa-org', subject: 'uoa-sub', teamId: 'uoa-team', tokenVersion: 3 }
const now = new Date('2026-10-16T10:00:00.000Z')

test('selected-team users join only live UOA roster fields to local product data', async () => {
  let receivedInput: unknown
  let userQuery: unknown
  const people: typeof listLiveTeamPeopleWithNames = async (_prisma, input) => {
    receivedInput = input
    return [
      { userId, displayName: null, email: null, orgRole: null, teamRole: 'member' },
      { userId: '55555555-5555-4555-8555-555555555555', displayName: 'Live name',
        email: 'live@example.test', orgRole: 'owner', teamRole: 'owner' },
    ]
  }
  const prisma = {
    user: { findMany: async (query: unknown) => {
      userQuery = query
      return [{
        id: userId,
        createdAt: now,
        updatedAt: now,
        channelMembers: [{ channelId }],
        statuses: [],
        email: 'stale-local@example.test',
        displayName: 'Stale local profile',
        organizationMembers: [{ role: 'admin' }],
      }]
    } },
  }
  const result = await listUoaUsersForTeam(prisma as never, {
    organizationId, teamId, userId, uoaIdentity: identity,
  }, people)

  assert.deepEqual(receivedInput, { organizationId, teamId, userId, uoaIdentity: identity })
  assert.deepEqual(userQuery, {
    where: { id: { in: [userId, '55555555-5555-4555-8555-555555555555'] } },
    select: {
      channelMembers: { where: { channel: { organizationId, teamId } }, select: { channelId: true } },
      createdAt: true,
      id: true,
      statuses: { where: { organizationId }, include: { schedules: true, rules: true },
        orderBy: { createdAt: 'asc' } },
      updatedAt: true,
    },
    orderBy: { createdAt: 'asc' },
  })
  assert.deepEqual(result, [{
    activeStatus: null,
    channelIds: [channelId],
    createdAt: now.toISOString(),
    displayName: null,
    email: null,
    id: userId,
    role: null,
    updatedAt: now.toISOString(),
  }], 'sparse UOA data remains null and no copied local profile or role leaks into the response')
})
