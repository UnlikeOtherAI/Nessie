import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createMetaGraphClient } from '@nessie/comms-meta'
import { claimCommsEndpointHealth, COMMS_WHATSAPP_REFUSED_SENTENCE, importWhatsAppEvent,
  sendCommsMetaReply } from '@nessie/team-admin'
import { loadCommsConversationAccess } from '../src/services/comms/access.js'
import { disconnectClientsWhatsApp } from '../src/services/comms/channel-disconnect.js'
import { commsEndpointRecord, commsEndpointRecordInclude } from '../src/services/comms/endpoint-record.js'
import { completeWhatsApp, previewWhatsApp, startWhatsApp } from '../src/services/comms/whatsapp-connect.js'
import { actor, commsRouteDeps, withFixture } from './comms-fixture.js'
import { metaApp, metaRouteDeps, mutation } from './comms-meta-fixture.js'
import { registerCustomerCommsEndpointLifecycleRoutes } from '../src/routes/customer-comms-endpoint-lifecycle.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const recordFor = async (prisma: PrismaClient, endpointId: string, viewerId: string, isAdmin = false) =>
  commsEndpointRecord(await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId },
    include: commsEndpointRecordInclude(viewerId) }), { isAdmin, userId: viewerId })

dbTest('a Team number Meta stops accepting needs reconnecting once, then reconnects and disconnects onto its own channel',
  () => withFixture(async fixture => {
    const { prisma, organizationId, memberId, outsiderId, teamId } = fixture
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId: memberId } },
      data: { role: 'member' } })
    const deps = commsRouteDeps(fixture, memberId)
    const owner = actor(organizationId, memberId)
    owner.actor.roles = ['member']
    const phoneId = String(randomInt(1_000_000, 9_999_999)), businessId = '200202', customerId = '15550002239'
    const config = { appId: '111111', appSecret: randomUUID(), webhookVerifyToken: randomUUID(),
      graphVersion: 'v26.0', loginConfigId: null, humanAgentTag: false }
    let tokenRejected = true
    const fetchImpl: typeof import('@nessie/runtime').safeFetch = async url => {
      const path = new URL(String(url)).pathname.split('/').at(-1)
      if (path === 'access_token') return Response.json({ access_token: randomUUID() })
      if (path === 'phone_numbers') return Response.json({ data: [{ id: phoneId, display_phone_number: '+15550002234',
        code_verification_status: 'VERIFIED', platform_type: 'CLOUD_API', status: 'CONNECTED' }] })
      if (path === 'subscribed_apps') return Response.json({ success: true })
      if (path === 'messages') return tokenRejected
        ? Response.json({ error: { code: 190 } }, { status: 401 }) : Response.json({ messages: [{ id: 'wamid.ok' }] })
      throw new Error('unexpected provider operation')
    }
    const graph = { config, fetchImpl }
    const connect = async (who: ReturnType<typeof actor>, audience: 'personal' | 'team' = 'team') => {
      const attempt = await startWhatsApp(deps, who)
      const preview = await previewWhatsApp(deps, who, graph, { attempt, code: 'fixture', businessId, phoneId })
      return completeWhatsApp(deps, who, graph, { proof: preview.proof, audience })
    }
    const { endpointId } = await connect(owner)
    const alerts = () => prisma.queueJob.findMany({
      where: { idempotencyKey: { startsWith: `clients-attention:endpoint:${endpointId}:` } } })
    try {
      const incoming = { kind: 'message' as const, phoneId, businessId, customerId, messageId: 'wamid.' + randomUUID(),
        occurredAt: new Date().toISOString(), text: 'Do you deliver on Sunday?', media: null }
      const saved = await importWhatsAppEvent(prisma, incoming, {})
      assert.ok(saved)
      const access = await loadCommsConversationAccess(prisma, owner, saved.conversationId)
      assert.ok(access?.permissions.canReply)
      const reply = { organizationId, conversationId: saved.conversationId, streamId: saved.streamId,
        inReplyToMessageId: saved.messageId, body: 'Yes, until noon.', idempotencyKey: randomUUID(),
        expectedRevision: access.conversation.revision,
        expectedSendFenceRevision: access.conversation.sendFenceRevision,
        authorize: async () => true, author: { kind: 'person' as const, userId: memberId } }
      const transport = { encryptionSecret: deps.encryptionKeyRing, client: createMetaGraphClient(graph),
        humanAgentTag: true }
      await assert.rejects(sendCommsMetaReply(prisma, reply, transport), { code: 'CHANNEL_NEEDS_RECONNECTING' })

      // The transition is claimed once: one alert job, the subscription no longer confirmed, the state on the record.
      const broken = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
      assert.equal(broken.syncHealthCode, 'provider_needs_reauthorization')
      assert.equal(broken.lastSyncError, COMMS_WHATSAPP_REFUSED_SENTENCE)
      assert.equal((broken.whatsappConnection as Record<string, unknown> | null)?.subscribedAt ?? null, null)
      assert.deepEqual((await alerts()).map(job => job.idempotencyKey),
        [`clients-attention:endpoint:${endpointId}:${broken.healthRevision}`])
      assert.equal(await claimCommsEndpointHealth(prisma, { endpointId, next: 'provider_needs_reauthorization' }), null)
      assert.equal((await alerts()).length, 1)
      const needs = await recordFor(prisma, endpointId, memberId)
      assert.deepEqual([needs.connection?.status, needs.canReply, needs.canDisconnect, needs.canManageAgents],
        ['needs_reauthorization', false, true, false])
      const waiting = await loadCommsConversationAccess(prisma, owner, saved.conversationId)
      assert.equal(waiting?.permissions.canReply, false)
      // Customers' messages keep arriving while it waits, but no agent is woken until Meta confirms it again.
      const wakes: string[] = []
      const arrival = async () => async (_tx: unknown, arrived: { messageId: string }) => {
        wakes.push(arrived.messageId)
      }
      assert.ok(await importWhatsAppEvent(prisma, { ...incoming, messageId: 'wamid.waiting', text: 'Hello?' }, {}, arrival))
      assert.deepEqual(wakes, [])

      // Another member cannot take the number over; the connecting member reconnects it onto the same channel.
      const teammate = actor(organizationId, outsiderId)
      teammate.actor.roles = ['member']
      await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId: outsiderId } },
        data: { role: 'member' } })
      await assert.rejects(connect(teammate), { code: 'NUMBER_IN_USE' })
      await assert.rejects(connect(owner, 'personal'), { code: 'NUMBER_IN_USE' })
      assert.equal((await connect(owner)).endpointId, endpointId)
      const healed = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId },
        include: { streams: true } })
      assert.deepEqual([healed.status, healed.syncHealthCode, healed.audience, healed.streams.length],
        ['active', 'healthy', 'team', 1])
      assert.ok((healed.whatsappConnection as Record<string, unknown> | null)?.subscribedAt)
      assert.equal((await recordFor(prisma, endpointId, memberId)).connection?.status, 'active')
      tokenRejected = false

      // Disconnect through the one channel route: delivery stops, the token goes, history stays.
      const app = metaApp()
      registerCustomerCommsEndpointLifecycleRoutes(app, metaRouteDeps(fixture, memberId, ['member']))
      const off = await app.inject(mutation('POST', `/api/comms/endpoints/${endpointId}/disconnect`, { confirm: true }))
      assert.equal(off.statusCode, 200)
      await app.close()
      const gone = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId },
        include: { streams: { include: { messages: true } } } })
      assert.equal(gone.status, 'disconnected')
      const goneWa = gone.whatsappConnection as Record<string, unknown> | null
      assert.deepEqual([goneWa?.tokenCiphertext ?? null, goneWa?.subscribedAt ?? null], [null, null])
      assert.equal(gone.streams[0]?.messages.filter(message => message.kind === 'inbound').length, 2)
      assert.equal(await importWhatsAppEvent(prisma, { ...incoming, messageId: 'wamid.after-off' }, {}), undefined)
      const disconnected = await recordFor(prisma, endpointId, memberId)
      assert.deepEqual([disconnected.connection?.status, disconnected.canDisconnect], ['disconnected', true])
      assert.equal(await disconnectClientsWhatsApp(prisma, { endpointId, organizationId, userId: memberId }), true)

      // A team administrator may reconnect a Team number too, and watches it from then on.
      await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId: outsiderId } },
        data: { role: 'admin' } })
      teammate.actor.roles = ['admin']
      assert.equal((await connect(teammate)).endpointId, endpointId)
      const back = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId },
        include: { grants: true } })
      assert.deepEqual([back.status, back.monitorUserId], ['active', outsiderId])
      assert.ok(back.grants.some(grant => grant.userId === outsiderId && grant.role === 'manager'))
      const next = await importWhatsAppEvent(prisma, { ...incoming, messageId: 'wamid.back', text: 'Thanks!' }, {}, arrival)
      assert.equal(next?.streamId, saved.streamId)
      assert.deepEqual(wakes, [next?.messageId])
    } finally {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `clients-attention:endpoint:${endpointId}:` } } })
    }
  }))
