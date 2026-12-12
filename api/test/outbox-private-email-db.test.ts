import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import {
  checkOutboxReply,
  commsConversationWhere, createLivePersonDisplayResolver, listOutboxEmailSenders, prepareOutboxItems,
  resolveOutboxFollowupAnchor, sendCommsMailboxReply,
} from '@nessie/team-admin'

import { registerCommsOutboxRoutes } from '../src/routes/comms/outbox.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import { registerCustomerCommsReplyRoutes } from '../src/routes/customer-comms-replies.js'
import { privateOutboxManagement } from '../src/services/comms/private-outbox-management.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { actor, commsRouteDeps, enableCommsMonitor, withFixture } from './comms-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const root = '/api/v1/comms/outbox'

dbTest('review existing team drafts using the owner’s private From without sharing the mailbox', () =>
  withFixture(async f => {
    const { prisma, organizationId, teamId, memberId: userId, outsiderId, endpointId } = f
    const address = 'robin@example.test'
    const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
    const scope = { organizationId, teamId, userId }
    const origin = 'https://admin.example.test'
    const encryptionKeyRing = 'isolated-private-outbox-fixture'
    await seedDefaultPolicies(prisma, organizationId, userId)
    await enableCommsMonitor(f)
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    await prisma.teamMember.create({ data: { userId: outsiderId, teamId } })
    const home = await ensurePersonalAssistantBootstrap(prisma, scope)
    const person = actor(organizationId, userId, teamId)
    const privateActor = { ...person, actionContext: { ...person.actionContext,
      agentId: home.agentId, channelId: home.channelId } }
    const mailbox = await prisma.mailboxConnection.create({ data: { organizationId, ownerUserId: userId,
      createdByUserId: userId, label: 'Robin', address, username: address, imapHost: 'imap.example.test',
      smtpHost: 'smtp.example.test', imapPort: 993, smtpPort: 465, status: 'active',
      credential: { create: { secretCiphertext: sealSecret(encryptionKeyRing, 'test-password',
        AT_REST_SECRET_PURPOSE.mailboxCredential) } } } })
    const agentScope = { ...scope, privateSenders: { kind: 'agent' as const, agentId: home.agentId } }
    const hasSender = (senders: { address: string }[]) => senders.some(s => s.address === address)
    assert.equal(hasSender(await listOutboxEmailSenders(prisma, agentScope)), false)
    await prisma.mailboxConnectionAgentAccess.create({ data: { organizationId, connectionId: mailbox.id,
      agentId: home.agentId, grantedByUserId: userId } })
    assert.equal(hasSender(await listOutboxEmailSenders(prisma, agentScope)), true)
    assert.equal(hasSender(await listOutboxEmailSenders(prisma, { ...scope,
      privateSenders: { kind: 'draft-owner' } })), true)
    const { created } = await prisma.$transaction(tx => prepareOutboxItems(tx, {
      ...scope, agentId: home.agentId, channel: 'email', endpointId, now: new Date(),
      request: { title: 'Introductions' }, requestedByUserId: userId, runId: null, threadId: null,
      messages: Array.from({ length: 31 }, (_, i) => ({ body: 'Hello', reason: 'Requested',
        subject: 'Introduction', to: { address: 'reader' + i + '@example.test', name: 'Reader' } })),
    }))
    let viewer = userId
    const sent: string[] = []
    const app = Fastify()
    registerCommsOutboxRoutes(app, { ...commsRouteDeps(f, userId), authSecret: 'private-outbox-thread-secret',
      requireActorContext: () => ({ ...actor(organizationId, viewer, teamId),
        tenant: { organizationId, teamId, projectId } }), encryptionKeyRing,
      personDisplays: createLivePersonDisplayResolver(), allowedCorsOrigins: new Set([origin]),
      parseHeaderValue: v => Array.isArray(v) ? v[0] : v, isJsonContentType: () => true,
    }, null, { sendMailbox: async (account, _mail) => { sent.push(account.address) } })
    try {
      const list = async () =>
        (await app.inject({ method: 'GET', url: root + '/email-senders' })).json().data.senders as
        { id: string; address: string }[]
      const id = (await list()).find(s => s.address === address)!.id
      const message = { senderEndpointId: id, body: 'Hello\n\nRobin | Praha\n' + address, subject: 'Introduction' }
      const edit = async (item: string, expectedRevision: number) => app.inject({ method: 'PATCH', headers: { origin },
        url: root + '/items/' + item, payload: { expectedRevision, message } })
      viewer = outsiderId
      assert.equal(hasSender(await list()), false)
      viewer = userId
      assert.equal(created.length, 31)
      const targets = created.map(item => ({ itemId: item.id, expectedRevision: 0 }))
      const sign = { action: 'outbox_set_sender' as const, senderEndpointId: id, drafts: targets,
        signature: 'Robin | Praha\n' + address }
      await assert.rejects(privateOutboxManagement(prisma, person, home.agentId, sign),
        { code: 'OUTBOX_NOT_AUTHORIZED' })
      const stale = targets.map((d, i) => i === 15 ? { ...d, expectedRevision: 99 } : d)
      await assert.rejects(privateOutboxManagement(prisma, privateActor, home.agentId, { ...sign, drafts: stale }),
        { code: 'OUTBOX_REVISION_CONFLICT' })
      assert.equal(await prisma.outboxItem.count({ where: { organizationId, emailSenderEndpointId: id } }), 0)
      assert.deepEqual(await privateOutboxManagement(prisma, privateActor, home.agentId, sign),
        { updated: 31, status: 'to_review' })
      for (const item of created) {
        const saved = await app.inject({ method: 'GET', url: root + '/items/' + item.id })
        assert.equal(saved.statusCode, 200, saved.body)
        assert.equal(saved.json().data.from, address)
        assert.equal(saved.json().data.status, 'to_review')
        assert.equal(saved.json().data.message.body, message.body)
      }
      const saved = await edit(created[0]!.id, 1)
      assert.equal(saved.statusCode, 200, saved.body)
      assert.deepEqual(sent, [])
      assert.equal((await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: mailbox.id } })).teamId, null)
      const send = () => app.inject({ method: 'POST', headers: { origin },
        url: root + '/items/' + created[0]!.id + '/send',
        payload: { expectedRevision: 2, message } })
      viewer = outsiderId
      assert.ok((await send()).statusCode >= 400)
      viewer = userId
      const delivered = await send()
      assert.equal(delivered.statusCode, 200, delivered.body)
      assert.equal(delivered.json().data.status, 'sent')
      assert.deepEqual(sent, [address])
      // The send opened a conversation that waits under Outbox › Sent until the customer writes back.
      const { conversationId } = await prisma.outboxItem.findUniqueOrThrow({ where: { id: created[0]!.id } })
      const opened = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId! },
        include: { streams: { include: { stream: { select: { endpointId: true, customerAddress: true } } } } } })
      assert.equal(opened.awaitingFirstReply, true)
      const inbox = { organizationId, actorUserId: userId, teamIds: [teamId],
        endpoints: opened.streams.map(({ stream }) => ({ id: stream.endpointId, teamId })) }
      const reach = async (criteria: { search?: string }) => prisma.commsConversation.count({ where: {
        AND: [commsConversationWhere(inbox, criteria), { id: opened.id }] } })
      assert.deepEqual([await reach({}), await reach({ search: opened.streams[0]!.stream.customerAddress })], [0, 1],
        'out of the Inbox, found by search')
      await prisma.mailboxConnection.update({ where: { id: mailbox.id },
        data: { ownershipRevision: { increment: 1 } } })
      const staleSender = await app.inject({ method: 'POST', headers: { origin },
        url: root + '/items/' + created[1]!.id + '/send',
        payload: { expectedRevision: 1, message } })
      assert.equal(staleSender.statusCode, 403, staleSender.body)
      assert.deepEqual(sent, [address])
    } finally { await app.close() }
  }))

dbTest('replied private Outbox emails appear in Clients Inbox for the team while keeping direct replies owner-only', () =>
  withFixture(async f => {
    const { prisma, organizationId, teamId, memberId: userId, outsiderId, endpointId } = f
    const address = 'robin@example.test'
    const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
    const scope = { organizationId, teamId, userId }
    const origin = 'https://admin.example.test'
    const encryptionKeyRing = 'isolated-private-outbox-fixture'
    await seedDefaultPolicies(prisma, organizationId, userId)
    await enableCommsMonitor(f)
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    await prisma.teamMember.create({ data: { userId: outsiderId, teamId } })
    const home = await ensurePersonalAssistantBootstrap(prisma, scope)
    await prisma.mailboxConnection.create({
      data: {
        organizationId, ownerUserId: userId, createdByUserId: userId, label: 'Robin', address, username: address,
        imapHost: 'imap.example.test', smtpHost: 'smtp.example.test', imapPort: 993, smtpPort: 465, status: 'active',
        credential: { create: { secretCiphertext: sealSecret(encryptionKeyRing, 'test-password',
          AT_REST_SECRET_PURPOSE.mailboxCredential) } },
      },
    })
    const { created } = await prisma.$transaction(tx => prepareOutboxItems(tx, {
      ...scope, agentId: home.agentId, channel: 'email', endpointId, now: new Date(),
      request: { title: 'Followups' }, requestedByUserId: userId, runId: null, threadId: null,
      messages: [{ body: 'Hello from Robin', reason: 'Requested', subject: 'Hello',
        to: { address: 'reader@example.test', name: 'Reader' } }],
    }))
    let viewer = userId
    const sent: string[] = []
    const app = Fastify()
    const deps = {
      ...commsRouteDeps(f, userId),
      authSecret: 'private-outbox-thread-secret',
      requireActorContext: () => ({ ...actor(organizationId, viewer, teamId),
        tenant: { organizationId, teamId, projectId } }),
      encryptionKeyRing,
      personDisplays: createLivePersonDisplayResolver(),
      allowedCorsOrigins: new Set([origin]),
      parseHeaderValue: (v: unknown) => Array.isArray(v) ? v[0] : v,
      isJsonContentType: () => true,
    } as Parameters<typeof registerCommsOutboxRoutes>[1]
    registerCommsOutboxRoutes(app, deps, null, { sendMailbox: async (account) => { sent.push(account.address) } })
    registerCustomerCommsConversationRoutes(app, deps, null, { stages: commsStagesReaderFor(deps) })
    registerCustomerCommsReplyRoutes(app, deps, null, null)
    try {
      const sendersRes = await app.inject({ method: 'GET', url: root + '/email-senders' })
      const senderId = (sendersRes.json().data.senders as Array<{ id: string; address: string }>)
        .find((s) => s.address === address)!.id
      const delivered = await app.inject({
        method: 'POST',
        headers: { origin },
        url: `${root}/items/${created[0]!.id}/send`,
        payload: {
          expectedRevision: 0,
          message: { senderEndpointId: senderId, body: 'Hello from Robin', subject: 'Hello' },
        },
      })
      assert.equal(delivered.statusCode, 200, delivered.body)
      const { conversationId } = await prisma.outboxItem.findUniqueOrThrow({ where: { id: created[0]!.id } })
      assert.ok(conversationId)
      const opened = await prisma.commsConversation.findUniqueOrThrow({
        where: { id: conversationId },
        include: { streams: true },
      })
      const streamId = opened.streams[0]!.streamId

      const inbound = await prisma.commsMessage.create({
        data: {
          conversationId, streamId, kind: 'inbound', providerMessageId: randomUUID(),
          rfcMessageId: 'reply@reader.example.test', body: 'Yes, tell me more',
          salesInboundKind: 'customer', salesParticipant: 'reader@example.test', occurredAt: new Date(),
        },
      })
      await prisma.commsConversation.update({
        where: { id: conversationId },
        data: { state: 'needs_reply', oldestNeedsReplyAt: new Date(), latestMessageAt: new Date() },
      })

      viewer = outsiderId
      const teammateInbox = await app.inject({ method: 'GET', url: '/api/v1/comms/conversations' })
      assert.equal(teammateInbox.statusCode, 200, teammateInbox.body)
      const row = (teammateInbox.json().data.conversations as Array<{ id: string; audience: string }>)
        .find((c) => c.id === conversationId)
      assert.ok(row, 'teammate sees replied private Outbox conversation in Clients Inbox')
      assert.equal(row.audience, 'team')

      const teammateDetail = await app.inject({ method: 'GET', url: `/api/v1/comms/conversations/${conversationId}` })
      assert.equal(teammateDetail.statusCode, 200, teammateDetail.body)
      const teammateConv = teammateDetail.json().data.conversation
      assert.equal(teammateConv.permissions.canRead, true)
      assert.equal(teammateConv.permissions.canNote, true)
      assert.equal(teammateConv.permissions.canReply, false)

      const teammateReply = await app.inject({
        method: 'POST',
        headers: { origin },
        url: `/api/v1/comms/conversations/${conversationId}/replies`,
        payload: {
          streamId, inReplyToMessageId: inbound.id, body: 'Teammate attempt',
          expectedRevision: teammateConv.revision,
          expectedSendFenceRevision: teammateConv.sendFenceRevision,
          idempotencyKey: randomUUID(), attachmentIds: [],
        },
      })
      assert.equal(teammateReply.statusCode, 409, teammateReply.body)

      viewer = userId
      const ownerDetail = await app.inject({ method: 'GET', url: `/api/v1/comms/conversations/${conversationId}` })
      assert.equal(ownerDetail.statusCode, 200, ownerDetail.body)
      const convDetail = ownerDetail.json().data.conversation
      assert.equal(convDetail.permissions.canReply, true)

      const directReply = await sendCommsMailboxReply(prisma, {
        organizationId, conversationId, streamId, inReplyToMessageId: inbound.id,
        idempotencyKey: randomUUID(), body: 'Happy to share details!',
        expectedRevision: convDetail.revision, expectedSendFenceRevision: convDetail.sendFenceRevision,
        author: { kind: 'person', userId }, authorize: async () => true,
      }, { encryptionSecret: encryptionKeyRing, sendMailbox: async (account) => { sent.push(account.address) } })
      assert.equal(directReply.deliveryState, 'sent')
      assert.deepEqual(sent, [address, address])

      const anchor = await prisma.$transaction(tx => resolveOutboxFollowupAnchor(tx, {
        conversationId, streamId, channel: 'email',
      }))
      assert.equal(anchor?.id, inbound.id)
      const latest = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
      await prisma.$transaction(tx => checkOutboxReply(tx, {
        binding: {
          conversationId, streamId, inReplyToMessageId: inbound.id,
          expectedRevision: latest.revision, expectedSendFenceRevision: latest.sendFenceRevision,
        },
        endpointId: senderId, teamId, organizationId, userId,
        channel: 'email', primary: 'reader@example.test', recipients: ['reader@example.test'],
      }))
    } finally { await app.close() }
  }))
