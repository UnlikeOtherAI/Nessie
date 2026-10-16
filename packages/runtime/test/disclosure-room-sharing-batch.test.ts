import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveRoomSharedMessages } from '../src/disclosure-access.js'
import { buildGrantPrisma } from './disclosure-access-fixture.js'

test('mixed-destination room shares never apply another room grant to a message', async () => {
  const { prisma, messageGrantQueries } = buildGrantPrisma({ messageGrants: [
    { audienceId: 'channel-2', grantedByUserId: 'granter-1', messageId: 'message-1' },
    { audienceId: 'channel-2', grantedByUserId: 'granter-1', messageId: 'message-2' },
  ] })
  const basis = [{ scopeId: 'project-1', scopeType: 'project' }]
  const result = await resolveRoomSharedMessages(prisma, {
    organizationId: 'org-1', channelId: 'channel-1', messages: [
      { agentId: null, basis, destinationChannelId: 'channel-1', messageId: 'message-1' },
      { agentId: null, basis, destinationChannelId: 'channel-2', messageId: 'message-2' },
    ],
  })
  assert.equal(result.has('message-1'), false, 'a share to channel-2 is not a share into channel-1')
  assert.equal(result.get('message-2'), 'granter-1')
  assert.equal(messageGrantQueries.length, 1, 'one grant query serves the complete mixed page')
  const query = messageGrantQueries[0] as { where: {
    audienceId: unknown; audienceKind: string; revokedAt: null; OR: unknown[]
  }; select: unknown }
  assert.deepEqual(query.where.audienceId, { in: ['channel-1', 'channel-2'] })
  assert.equal(query.where.audienceKind, 'channel')
  assert.equal(query.where.revokedAt, null)
  assert.ok(query.where.OR.length > 0)
  assert.deepEqual(query.select, { audienceId: true, grantedByUserId: true, messageId: true })
})
