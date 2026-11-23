import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveChannelMentionAudience } from '../src/services/channel-mention-audience.js'

const actor = { actor: { actorId: 'viewer', actorType: 'user', roles: ['member'] },
  tenant: { organizationId: 'org', teamId: 'team' }, actionContext: { requestId: 'mention',
    uoaIdentity: { subject: 'original-human', organizationId: 'uoa-org', teamId: 'uoa-team',
      tokenVersion: 2, assuranceCredentialId: 'original-credential' } },
} as AuthorizedActionContext
const channel = { id: 'room', organizationId: 'org', type: 'standard', visibility: 'private',
  systemChannelType: null, dashboardId: null, deletedAt: null, members: [{ userId: 'viewer' }] }
const prisma = { channel: { findFirst: async () => channel, findUnique: async () => channel },
  channelMember: { findUnique: async () => ({ role: 'member' }) },
  // A stale local roster must never restore a removed UOA person.
  organizationMember: { findMany: async () => { throw new Error('LOCAL_ROSTER_READ') } },
} as unknown as PrismaClient

test('private-room invite candidates use current selected-team people and the original identity', async () => {
  const result = await resolveChannelMentionAudience(prisma, actor, {
    channelId: 'room', userIds: ['current-person', 'removed-person', 'viewer'],
  }, async (_db, scope) => {
    assert.deepEqual(scope, { organizationId: 'org', teamId: 'team', uoaIdentity: actor.actionContext.uoaIdentity })
    return [{ userId: 'current-person' }]
  })
  assert.deepEqual(result, { kind: 'resolved', audience: {
    outsiderUserIds: ['current-person'], viewerCanAddMembers: true, unavailable: true,
  } })
})

test('a directory outage does not fall back to the historical membership mirror', async () => {
  await assert.rejects(resolveChannelMentionAudience(prisma, actor, {
    channelId: 'room', userIds: ['removed-person'],
  }, async () => { throw new Error('UOA_UNAVAILABLE') }), /UOA_UNAVAILABLE/)
})
