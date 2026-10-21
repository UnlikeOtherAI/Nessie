import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { LiveEntitlements } from '../src/uoa-live-entitlements.js'
import { resolveCommsActivityRoomAccess } from '../src/comms-activity-access.js'

const viewer = { channelId: 'room', organizationId: 'org', teamId: 'team', userId: 'user' }
const live = (teamIds: string[]): LiveEntitlements => ({ kind: 'uoa', organizationId: 'org',
  userId: 'user', organizationRole: 'admin', teamIds, teamRoles: {} })

test('Clients activity asks the live selected-team audience, never a stored UOA membership', async () => {
  let localReads = 0
  const prisma = {
    commsEndpoint: { findFirst: async () => ({ status: 'active', grants: [] }) },
    teamMember: { count: async () => { localReads++; return 1 } },
  } as unknown as PrismaClient
  assert.deepEqual(await resolveCommsActivityRoomAccess(prisma, viewer, async () => live(['team'])),
    { canPost: false })
  assert.equal(await resolveCommsActivityRoomAccess(prisma, viewer, async () => live(['other-team'])), null)
  assert.equal(await resolveCommsActivityRoomAccess(prisma, viewer, async () => ({ kind: 'denied' })), null)
  assert.equal(localReads, 0, 'a stale local membership must not rescue revoked UOA access')
})

test('reading activity does not grant a team viewer permission to steer the responder', async () => {
  for (const role of [null, 'responder', 'manager']) {
    const prisma = { commsEndpoint: { findFirst: async () => ({
      status: 'active', grants: role ? [{ role }] : [],
    }) } } as unknown as PrismaClient
    assert.deepEqual(await resolveCommsActivityRoomAccess(prisma, viewer, async () => live(['team'])),
      { canPost: role !== null })
  }
  const disconnected = { commsEndpoint: { findFirst: async () => ({
    status: 'disconnected', grants: [{ role: 'manager' }],
  }) } } as unknown as PrismaClient
  assert.deepEqual(await resolveCommsActivityRoomAccess(disconnected, viewer, async () => live(['team'])),
    { canPost: false }, 'disconnected activity remains readable but cannot steer a responder')
})
