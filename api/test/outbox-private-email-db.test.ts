import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import {
  commsConversationWhere, createLivePersonDisplayResolver, listOutboxEmailSenders, prepareOutboxItems,
} from '@nessie/team-admin'

import { registerCommsOutboxRoutes } from '../src/routes/comms/outbox.js'
import { privateOutboxManagement } from '../src/services/comms/private-outbox-management.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { actor, commsRouteDeps, enableCommsMonitor, withFixture } from './comms-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const root = '/api/comms/outbox'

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
