import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma, type PrismaClient } from '@prisma/client'
import { startCallForUser } from '../src/call-start.js'

test('call start returns scalar call/invite facts and commits ring jobs without reading human profiles', async () => {
  const organizationId = 'call-facts-org'
  const channelId = 'call-facts-channel'
  const callerId = 'original-caller'
  const inviteeIds = ['second-invitee', 'first-invitee']
  const now = new Date('2026-10-15T12:00:00Z')
  const writes: Prisma.Sql[] = []
  let transactions = 0
  let liveMembershipChecks = 0
  let createdData: Record<string, unknown> | undefined
  const membership = async ({ where }: { where: Record<string, unknown> }) => {
    assert.equal(where.organizationId, organizationId)
    assert.equal(where.userId, callerId)
    assert.equal(where.deactivatedAt, null)
    return { id: 'active-org-membership' }
  }
  const channelMembership = async ({ where }: { where: Record<string, unknown> }) => {
    assert.deepEqual(where, { channelId, userId: callerId })
    return { id: 'channel-membership' }
  }
  const members = async ({ select }: { select: Record<string, unknown> }) => {
    assert.deepEqual(select, { userId: true })
    return [callerId, ...inviteeIds].map(userId => ({ userId }))
  }
  const tx = {
    organizationMember: { findFirst: async (input: Parameters<typeof membership>[0]) => {
      liveMembershipChecks += 1
      return membership(input)
    } },
    channelMember: { findFirst: async (input: Parameters<typeof channelMembership>[0]) => {
      liveMembershipChecks += 1
      return channelMembership(input)
    }, findMany: members },
    call: { create: async ({ data, include }: {
      data: Record<string, unknown> & { invites: { create: Array<{ userId: string; state: string }> } };
      include: Prisma.CallInclude
    }) => {
      // This privacy contract fails before returning a fixture if any human relation is requested.
      assert.equal(include.startedBy, undefined)
      assert.equal(include.invites, true)
      assert.equal(include.participants, true)
      assert.deepEqual(include.channel, { select: { label: true } })
      assert.deepEqual(data.invites.create, inviteeIds.map(userId => ({ userId, state: 'ringing' })))
      createdData = data
      return { id: 'new-call', ...data, roomId: 'existing-room', endedAt: null,
        channel: { label: 'Product channel' }, participants: [],
        invites: data.invites.create.map((invite, index) => ({ id: `invite-${index}`, callId: 'new-call',
          ...invite, respondedAt: null })) }
    } },
    $executeRaw: async (sql: Prisma.Sql) => { writes.push(sql); return 1 },
  }
  const prisma = {
    channel: { findUnique: async () => ({ id: channelId, organizationId,
      systemChannelType: null, teamId: 'target-team' }) },
    organizationMember: { findFirst: membership },
    channelMember: { findFirst: channelMembership, findMany: members },
    team: { findUnique: async () => ({ callProvider: 'jitsi', project: { organizationId } }) },
    $transaction: async (run: (client: typeof tx) => Promise<unknown>) => { transactions += 1; return run(tx) },
  } as unknown as PrismaClient
  const call = await startCallForUser(prisma, { actingUserId: callerId, channelId,
    expectedOrganizationId: organizationId, createdViaAgentId: 'requesting-agent' }, {
    now: () => now, env: { NESSIE_CALL_RING_TIMEOUT_MS: '45000' },
    callLink: { env: { NESSIE_JITSI_DOMAIN: 'meet.example.test' }, randomBytes: size => new Uint8Array(size) },
  })
  assert.equal(transactions, 1)
  assert.equal(liveMembershipChecks, 2)
  assert.equal(call.id, 'new-call')
  assert.equal(call.startedById, callerId)
  assert.equal(call.createdViaAgentId, 'requesting-agent')
  assert.equal(call.channelId, channelId)
  assert.equal(call.roomId, 'existing-room')
  assert.equal(call.provider, 'jitsi')
  assert.equal(call.status, 'ringing')
  assert.equal(call.meetingUri.startsWith('https://meet.example.test/nessie-'), true)
  assert.equal(call.startedAt, now)
  assert.equal(call.ringExpiresAt?.toISOString(), '2026-10-15T12:00:45.000Z')
  assert.equal(call.revision, 0)
  assert.deepEqual(call.invites.map(invite => [invite.userId, invite.state, invite.respondedAt]),
    inviteeIds.map(userId => [userId, 'ringing', null]))
  assert.deepEqual(call.participants, [])
  assert.equal(Object.hasOwn(call, 'startedBy'), false)
  assert.equal(call.invites.some(invite => Object.hasOwn(invite, 'user')), false)
  assert.equal(createdData?.status, 'ringing')
  assert.deepEqual(writes.map(sql => [sql.values[0], JSON.parse(String(sql.values[1]))]), [
    ['call.ring-timeout', { callId: call.id }],
    ...inviteeIds.map(userId => ['call.ring-dispatch', { callId: call.id, userId }]),
  ])
})
