import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import type { AuthorizedActionContext, CommsMessage } from '@nessie/schemas'
import { UoaRosterRejectedError } from '@nessie/team-admin'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import { registerCustomerCommsMessageRoutes } from '../src/routes/customer-comms-messages.js'
import { registerCustomerCommsSenderRoutes } from '../src/routes/customer-comms-senders.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Clients detail/history/sender GETs use canonical authors without losing history', async () => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const ids = { organizationId: randomUUID(), projectId: randomUUID(), teamId: randomUUID(),
    viewerId: randomUUID(), authorId: randomUUID(), endpointId: randomUUID(), conversationId: randomUUID(),
    streamId: randomUUID(), contactId: randomUUID(), identityId: randomUUID() }
  const messageIds = Array.from({ length: 201 }, () => randomUUID())
  const externalOrgId = `message-org-${ids.organizationId}`
  const externalTeamId = `message-team-${ids.teamId}`
  const identity = { organizationId: externalOrgId, teamId: externalTeamId,
    subject: `viewer-${ids.viewerId}`, tokenVersion: 5 }
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: ids.viewerId, roles: ['member'] },
    tenant: { organizationId: ids.organizationId, teamId: ids.teamId },
    actionContext: { requestId: ids.conversationId, uoaIdentity: identity,
      uoaTeamRoles: { [externalTeamId]: 'member' } } }
  let status: 200 | 403 | 503 = 200
  let reads = 0
  let passed = false
  try {
    await prisma.organization.create({ data: { id: ids.organizationId, name: 'Message display', externalOrgId } })
    await prisma.user.createMany({ data: [
      { id: ids.viewerId, email: `${ids.viewerId}@example.test`,
        displayName: 'Copied viewer', uoaSub: identity.subject },
      { id: ids.authorId, email: `${ids.authorId}@example.test`, displayName: 'Local author',
        uoaSub: `author-${ids.authorId}` },
    ] })
    await prisma.project.create({ data: { id: ids.projectId, organizationId: ids.organizationId, name: 'Clients' } })
    await prisma.team.create({ data: { id: ids.teamId, projectId: ids.projectId,
      name: 'Support', externalOrgId, externalTeamId } })
    await prisma.commsEndpoint.create({ data: { id: ids.endpointId, organizationId: ids.organizationId,
      teamId: ids.teamId, provider: 'email', externalAccountId: ids.endpointId,
      label: 'Support', address: 'support@example.test' } })
    await prisma.commsEndpointGrant.create({ data: { endpointId: ids.endpointId, userId: ids.viewerId,
      role: 'manager', grantedByUserId: ids.viewerId } })
    await prisma.commsContact.create({ data: { id: ids.contactId,
      organizationId: ids.organizationId, teamId: ids.teamId } })
    await prisma.commsContactIdentity.create({ data: { id: ids.identityId, organizationId: ids.organizationId,
      teamId: ids.teamId, contactId: ids.contactId, provider: 'email', senderKey: 'customer@example.test',
      firstSeenAt: new Date(), lastSeenAt: new Date() } })
    await prisma.commsConversation.create({ data: { id: ids.conversationId,
      organizationId: ids.organizationId, topic: 'Original history', state: 'resolved', revision: 4 } })
    await prisma.commsStream.create({ data: { id: ids.streamId, endpointId: ids.endpointId,
      externalStreamId: ids.streamId, customerAddress: 'customer@example.test', identityId: ids.identityId,
      conversations: { create: { conversationId: ids.conversationId } } } })
    await prisma.commsMessage.createMany({ data: messageIds.map((id, index) => ({ id,
      conversationId: ids.conversationId, streamId: ids.streamId, kind: 'outbound' as const,
      authorUserId: ids.authorId, authorLabel: 'Copied author snapshot', body: `Verbatim history ${index}`,
      occurredAt: new Date(Date.UTC(2026, 9, 15, 9, 0, 0, index)),
    })) })
    const deps = { prisma, requireActorContext: () => actor, requireUserActor: () => true,
      encryptionKeyRing: 'isolated-test-encryption-key',
      config: { mode: 'local', integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
    } as unknown as RouteDeps
    const historicalPeople = { readDisplay: async (input: {
      externalOrgId: string; subject: string; identity: unknown
    }) => {
      reads += 1
      assert.deepEqual(input.identity, identity)
      assert.equal(input.externalOrgId, externalOrgId)
      assert.equal(input.subject, `author-${ids.authorId}`)
      if (status !== 200) throw new UoaRosterRejectedError('sensitive upstream detail', status)
      return { id: input.subject, name: null, deleted: false }
    } }
    registerApiErrorHandler(app)
    registerCustomerCommsConversationRoutes(app, deps, null, { historicalPeople,
      lifecycle: async () => ({ state: 'ready', teamId: ids.teamId, provider: 'hubspot', stages: [], total: 0 }) })
    registerCustomerCommsMessageRoutes(app, deps, historicalPeople)
    registerCustomerCommsSenderRoutes(app, deps, historicalPeople)
    const root = `/api/comms/conversations/${ids.conversationId}`
    const urls = [root, `${root}/messages`, `${root}/sender?identityId=${ids.identityId}`]
    const checkPage = async (url: string, count: number, name: string | null, first: number) => {
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 200, response.body)
      const data = response.json<{ data: { messages: CommsMessage[];
        nextMessagesCursor?: string; nextCursor?: string } }>().data
      assert.equal(data.messages.length, count)
      assert.deepEqual(data.messages.map(message =>
        [message.id, message.authorUserId, message.authorLabel, message.body]),
        messageIds.slice(first, first + count).map((id, offset) =>
          [id, ids.authorId, name, `Verbatim history ${first + offset}`]))
      return data.nextCursor ?? data.nextMessagesCursor
    }
    for (const url of urls) {
      const before = reads
      const cursor = await checkPage(url, 200, null, 1)
      assert.equal(reads, before + 1, 'one original author read per page, not per message')
      assert.ok(cursor)
      const continuation = url === root ? `${root}/messages?before=${cursor}`
        : `${url}${url.includes('?') ? '&' : '?'}before=${cursor}`
      await checkPage(continuation, 1, null, 0)
    }
    for (const refused of [403, 503] as const) {
      status = refused
      for (const url of urls) {
        const response = await app.inject({ method: 'GET', url })
        assert.equal(response.statusCode, refused, response.body)
        assert.equal(response.json<{ error: { code: string } }>().error.code,
          refused === 403 ? 'UOA_AUTHOR_ACCESS_REVOKED' : 'UOA_AUTHORS_UNAVAILABLE')
        assert.equal(response.body.includes('Copied author snapshot'), false)
        assert.equal(response.body.includes('sensitive'), false)
      }
    }
    status = 200
    await checkPage(root, 200, null, 1)
    await prisma.organization.update({ where: { id: ids.organizationId }, data: { externalOrgId: null } })
    await prisma.team.update({ where: { id: ids.teamId }, data: { externalOrgId: null, externalTeamId: null } })
    await prisma.user.updateMany({ where: { id: { in: [ids.viewerId, ids.authorId] } }, data: { uoaSub: null } })
    await prisma.organizationMember.create({ data: { organizationId: ids.organizationId,
      userId: ids.viewerId, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: ids.teamId, userId: ids.viewerId } })
    delete actor.actionContext.uoaIdentity
    delete actor.actionContext.uoaTeamRoles
    const beforeLocal = reads
    for (const url of urls) await checkPage(url, 200, 'Local author', 1)
    assert.equal(reads, beforeLocal)
    const stored = await prisma.commsMessage.findMany({ where: { conversationId: ids.conversationId } })
    assert.equal(stored.length, 201)
    assert.equal(stored.every(message => message.authorLabel === 'Copied author snapshot'), true)
    passed = true
  } finally {
    if (!passed) console.warn('Failed Clients message display fixture retained', {
      ...ids, firstMessageId: messageIds[0], lastMessageId: messageIds.at(-1),
    })
    try {
      await app.close()
      if (passed) {
        await prisma.organization.delete({ where: { id: ids.organizationId } })
        await prisma.user.deleteMany({ where: { id: { in: [ids.viewerId, ids.authorId] } } })
      }
    } finally { await prisma.$disconnect() }
  }
})
