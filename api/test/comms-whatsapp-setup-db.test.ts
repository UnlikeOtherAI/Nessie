import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import test from 'node:test'
import { importWhatsAppEvent, sendCommsMetaReply } from '@nessie/team-admin'
import { createMetaGraphClient } from '@nessie/comms-meta'
import { startWhatsApp, previewWhatsApp, completeWhatsApp } from '../src/services/comms/whatsapp-connect.js'
import { loadCommsConversationAccess } from '../src/services/comms/access.js'
import { shareWhatsAppNumber } from '../src/services/comms/share-whatsapp.js'
import { actor, commsRouteDeps, withFixture } from './comms-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('a member connects a private number, retries subscription without repeating registration, and keeps replies private', () =>
  withFixture(async fixture => {
    const { prisma, organizationId, memberId, outsiderId, teamId } = fixture
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    const deps = commsRouteDeps(fixture, memberId)
    const owner = actor(organizationId, memberId)
    const teammate = actor(organizationId, outsiderId)
    owner.actor.roles = ['member']
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId: memberId } },
      data: { role: 'member' } })
    const phoneId = String(randomInt(1_000_000,9_999_999)), businessId = '200101', customerId = '15550001239'
    const config = { appId: '111111', appSecret: randomUUID(), webhookVerifyToken: randomUUID(),
      graphVersion: 'v26.0', loginConfigId: null, humanAgentTag: false }
    let registered = false, subscriptionFails = true, wrongPin = true, sends = 0
    const mutations: string[] = []
    const token = randomUUID()
    const fetchImpl: typeof import('@nessie/runtime').safeFetch = async (url, init) => {
      const path = new URL(String(url)).pathname.split('/').at(-1)
      if (path === 'access_token') return Response.json({ access_token: token })
      if (path === 'phone_numbers') return Response.json({ data: [{ id: phoneId, display_phone_number: '+15550001234',
        code_verification_status: 'VERIFIED', platform_type: 'CLOUD_API', status: registered ? 'CONNECTED' : 'PENDING' }] })
      mutations.push(String(path))
      if (path === 'register') {
        assert.match(JSON.parse(String(init?.body)).pin, /^\d{6}$/)
        if (wrongPin) return Response.json({ error: { code: 133005 } }, { status: 400 })
        registered = true; return Response.json({ success: true })
      }
      if (path === 'subscribed_apps') return subscriptionFails
        ? Response.json({ error: { code: 100 } }, { status: 400 }) : Response.json({ success: true })
      if (path === 'messages') { sends++; throw new Error('simulated response timeout') }
      throw new Error('unexpected provider operation')
    }
    const graph = { config, fetchImpl }
    const signup = await startWhatsApp(deps, owner)
    const input = { attempt: signup, code: 'fixture', businessId, phoneId }
    await assert.rejects(previewWhatsApp(deps, teammate, graph, input), { code: 'SETUP_EXPIRED' })
    const preview = await previewWhatsApp(deps, owner, graph, input)
    assert.equal(preview.needsRegistration, true)
    assert.equal(await prisma.commsEndpoint.count({ where: { whatsappPhoneId: phoneId } }), 0)
    assert.deepEqual(mutations, [])
    const review = { proof: preview.proof, audience: 'personal' as const }
    await assert.rejects(completeWhatsApp(deps, teammate, graph, review), { code: 'SETUP_EXPIRED' })
    await assert.rejects(completeWhatsApp(deps, owner, graph, review), { code: 'PIN_REQUIRED' })
    const pin = String(randomInt(100_000, 999_999))
    await assert.rejects(completeWhatsApp(deps, owner, graph, { ...review, pin }), { code: 'PIN_MISMATCH' })
    wrongPin = false
    await assert.rejects(completeWhatsApp(deps, owner, graph, { ...review, pin }), { code: 'SETUP_PENDING' })
    const pending = await prisma.commsEndpoint.findUniqueOrThrow({ where: { whatsappPhoneId: phoneId } })
    assert.equal((pending.whatsappConnection as Record<string, unknown> | null)?.subscribedAt ?? null, null)
    assert.equal(pending.status, 'read_only')
    const incoming = { kind: 'message' as const, phoneId, businessId, customerId, messageId: 'wamid.' + randomUUID(),
      occurredAt: new Date().toISOString(), text: 'Test inquiry', media: null }
    assert.equal(await importWhatsAppEvent(prisma, incoming, {}), undefined)
    subscriptionFails = false
    const connected = await completeWhatsApp(deps, owner, graph, review)
    assert.deepEqual(mutations, ['register','register','subscribed_apps','subscribed_apps'])
    const again = await completeWhatsApp(deps, owner, graph, review)
    assert.equal(again.endpointId, connected.endpointId)
    const newAttempt = await startWhatsApp(deps, teammate)
    const other = await previewWhatsApp(deps, teammate, graph, { ...input, attempt: newAttempt })
    assert.equal(other.needsRegistration, false)
    await assert.rejects(completeWhatsApp(deps, teammate, graph, { audience: 'team', proof: other.proof }), { code: 'NUMBER_IN_USE' })
    const saved = await importWhatsAppEvent(prisma, incoming, {})
    assert.ok(saved)
    assert.equal(await importWhatsAppEvent(prisma, incoming, {}), undefined)
    assert.equal(await loadCommsConversationAccess(prisma, teammate, saved.conversationId), null)
    const access = await loadCommsConversationAccess(prisma, owner, saved.conversationId)
    assert.ok(access?.permissions.canReply)
    assert.equal(access.conversation.assignedUserId, memberId)
    const client = createMetaGraphClient(graph)
    const reply = { organizationId, conversationId: saved.conversationId, streamId: saved.streamId,
      inReplyToMessageId: saved.messageId, body: 'Fixture answer', idempotencyKey: randomUUID(),
      expectedRevision: access.conversation.revision, expectedSendFenceRevision: access.conversation.sendFenceRevision,
      authorize: async () => true, author: { kind: 'person' as const, userId: memberId } }
    const transport = { encryptionSecret: deps.encryptionKeyRing, client, humanAgentTag: true }
    await assert.rejects(sendCommsMetaReply(prisma, reply, transport), { code: 'DELIVERY_UNKNOWN' })
    assert.equal((await sendCommsMetaReply(prisma, reply, transport)).deliveryState, 'delivery_unknown')
    await importWhatsAppEvent(prisma, { kind: 'status', phoneId, businessId, customerId,
      sendKey: reply.idempotencyKey, status: 'delivered', messageId: 'wamid.out', occurredAt: new Date().toISOString() }, {})
    assert.equal((await sendCommsMetaReply(prisma, reply, transport)).deliveryState, 'sent')
    assert.equal(sends, 1)
    const choice = { id: connected.endpointId, address: preview.address, teamId }
    await prisma.commsMessage.create({ data: { conversationId: saved.conversationId, streamId: saved.streamId,
      kind: 'note', body: 'Private note', authorUserId: memberId, occurredAt: new Date() } })
    await assert.rejects(shareWhatsAppNumber(deps, teammate, choice))
    const shared = await shareWhatsAppNumber(deps, owner, choice)
    assert.deepEqual(await shareWhatsAppNumber(deps, owner, choice), shared)
    assert.equal(await loadCommsConversationAccess(prisma, teammate, saved.conversationId), null)
    const teamStream = await prisma.commsStream.findFirstOrThrow({ where: { endpointId: shared.endpointId },
      include: { messages: { orderBy: { occurredAt: 'asc' } }, conversations: true } })
    assert.deepEqual(teamStream.messages.map(message => message.body), [incoming.text, reply.body])
    assert.ok(teamStream.identityId)
    assert.ok((await loadCommsConversationAccess(prisma, teammate,
      teamStream.conversations[0]!.conversationId))?.permissions.canReply)
    assert.equal(await importWhatsAppEvent(prisma, incoming, {}), undefined)
    const next = await importWhatsAppEvent(prisma, { ...incoming, messageId: 'wamid.after', text: 'New team message' }, {})
    assert.equal(next?.streamId, teamStream.id)
    assert.equal(await prisma.commsMessage.count({ where: { conversationId: saved.conversationId, kind: 'note' } }), 1)
  }))
