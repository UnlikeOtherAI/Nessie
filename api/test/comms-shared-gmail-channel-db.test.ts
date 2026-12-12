import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { ConnectResult } from '@nessie/comms-connect'
import { scopesForCapabilities } from '@nessie/schemas/google-capabilities'
import { persistConnectedAccount } from '../src/routes/comms/persist.js'
import { registerCustomerCommsEndpointLifecycleRoutes } from '../src/routes/customer-comms-endpoint-lifecycle.js'
import { commsEndpointRecord, commsEndpointRecordInclude } from '../src/services/comms/endpoint-record.js'
import { reviewGoogleMailboxShare, shareGoogleMailbox } from '../src/services/comms/gmail-sharing.js'
import { actor, commsRouteDeps, withFixture } from './comms-fixture.js'
import { metaApp, metaRouteDeps, mutation } from './comms-meta-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const googleSignIn = (): ConnectResult => {
  const scopes = scopesForCapabilities(['gmail.read', 'gmail.compose'])
  return { externalTenantId: 'google', externalUserId: `shared-${randomUUID()}@example.test`,
    providerAccountId: randomUUID(), grantedScopes: scopes,
    credential: { accessToken: randomUUID(), refreshToken: randomUUID(), scopes } }
}

const recordFor = async (prisma: PrismaClient, endpointId: string, viewerId: string, isAdmin = false) =>
  commsEndpointRecord(await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId },
    include: commsEndpointRecordInclude(viewerId) }), { isAdmin, userId: viewerId })

dbTest('a shared Gmail says when it needs its owner again; Disconnect unbinds the Team channel, sharing rebinds it', () =>
  withFixture(async fixture => {
    const { prisma, organizationId, teamId, memberId, outsiderId } = fixture
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    const owner = actor(organizationId, memberId)
    const deps = commsRouteDeps(fixture, memberId)
    const id = await persistConnectedAccount(prisma, { organizationId, teamId, userId: memberId, sourceActor: owner,
      provider: 'google', encryptionSecret: deps.encryptionKeyRing, connect: googleSignIn() })
    const review = await reviewGoogleMailboxShare(prisma, owner, id)
    const { endpointId } = await shareGoogleMailbox(prisma, owner, id, review)
    try {
      const healthy = await recordFor(prisma, endpointId, memberId)
      assert.deepEqual([healthy.connection?.status, healthy.canReply, healthy.canDisconnect], ['active', true, true])
      // A team administrator manages a Team channel without a grant of their own.
      assert.equal((await recordFor(prisma, endpointId, outsiderId, true)).canDisconnect, true)

      // A refused Google grant, and an owner the sync found without team access, both read as needing reconnecting.
      await prisma.commsConnection.update({ where: { id }, data: { status: 'needs_reauthorization' } })
      const revoked = await recordFor(prisma, endpointId, memberId)
      assert.deepEqual([revoked.connection?.status, revoked.canReply, revoked.canSync],
        ['needs_reauthorization', false, false])
      await prisma.commsConnection.update({ where: { id }, data: { status: 'active' } })
      await prisma.commsEndpoint.update({ where: { id: endpointId },
        data: { syncHealthCode: 'monitor_needs_reauthorization' } })
      assert.equal((await recordFor(prisma, endpointId, memberId)).connection?.status, 'needs_reauthorization')
      await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { syncHealthCode: 'healthy' } })
      assert.equal((await recordFor(prisma, endpointId, memberId)).connection?.status, 'active')

      const conversation = await prisma.commsConversation.create({ data: { organizationId, topic: 'Quote',
        state: 'needs_reply' } })
      const stream = await prisma.commsStream.create({ data: { endpointId, externalStreamId: 'shared-thread',
        customerAddress: 'client@example.test', conversations: { create: { conversationId: conversation.id } } } })
      await prisma.commsMessage.create({ data: { conversationId: conversation.id, streamId: stream.id, kind: 'inbound',
        body: 'A quote, please', occurredAt: new Date() } })

      // A regular teammate holds no management of the channel; its owner disconnects it through the channel route.
      await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId: outsiderId } },
        data: { role: 'member' } })
      const disconnect = async (userId: string, roles: string[]) => {
        const app = metaApp()
        registerCustomerCommsEndpointLifecycleRoutes(app, metaRouteDeps(fixture, userId, roles))
        const response = await app.inject(mutation('POST', `/api/v1/comms/endpoints/${endpointId}/disconnect`,
          { confirm: true }))
        await app.close()
        return response.statusCode
      }
      assert.equal(await disconnect(outsiderId, ['member']), 404)
      assert.equal(await disconnect(memberId, ['admin']), 200)

      const channel = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId },
        include: { streams: { include: { messages: true } }, activities: true } })
      assert.deepEqual([channel.status, channel.gmailConnectionId], ['disconnected', null])
      assert.ok(channel.gmailProviderAccountId)
      assert.equal(channel.streams[0]?.messages.length, 1)
      assert.ok(channel.activities.some(row => row.kind === 'endpoint_disconnected' && row.actorUserId === memberId))
      // The owner's own Google connection, its consent and credential are untouched.
      const google = await prisma.commsConnection.findUniqueOrThrow({ where: { id }, include: { credential: true } })
      assert.equal(google.status, 'active')
      assert.ok(google.credential)
      const after = await recordFor(prisma, endpointId, memberId)
      assert.deepEqual([after.status, after.connection?.status, after.canReply], ['disconnected', 'disconnected', false])

      // Sharing the same Google account again reconnects this channel in place, with its history and audience.
      const again = await reviewGoogleMailboxShare(prisma, owner, id)
      assert.equal(again.endpointId, null)
      assert.deepEqual(await shareGoogleMailbox(prisma, owner, id, again), { endpointId })
      const reconnected = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId },
        include: { streams: { include: { messages: true } }, activities: true } })
      assert.deepEqual([reconnected.status, reconnected.gmailConnectionId, reconnected.audience], ['active', id, 'team'])
      assert.equal(reconnected.streams[0]?.messages.length, 1)
      // Mail that arrived while it was disconnected is history, not new mail to answer.
      assert.ok(reconnected.senderActivatedAt! > channel.senderActivatedAt!)
      assert.ok(reconnected.activities.some(row => row.kind === 'endpoint_enrolled'
        && (row.detail as { reconnected?: boolean }).reconnected === true))
      assert.equal(await prisma.queueJob.count({ where: {
        idempotencyKey: { startsWith: `comms-initial-history:${endpointId}` } } }), 2)
      assert.deepEqual([(await recordFor(prisma, endpointId, memberId)).connection?.status], ['active'])
      assert.equal((await reviewGoogleMailboxShare(prisma, owner, id)).endpointId, endpointId)
    } finally {
      await prisma.queueJob.deleteMany({ where: {
        idempotencyKey: { startsWith: `comms-initial-history:${endpointId}` } } })
    }
  }))
