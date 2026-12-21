import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import Fastify from 'fastify'

import { registerCustomerCommsSenderRoutes } from '../src/routes/customer-comms-senders.js'
import { registerThreadMessageReadRoute } from '../src/routes/thread-message-read.js'
import { loadCommsConversationAccesses } from '../src/services/comms/access.js'
import { actor, commsRouteDeps, enableCommsMonitor, withFixture } from './comms-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('sender activity shares room checks and preserves the single feed, disclosure and cursors', async () => {
  await withFixture(async fixture => {
    const { organizationId, teamId, memberId, endpointId, conversationId, streamId } = fixture
    await enableCommsMonitor(fixture)
    const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
    const queries: string[] = []
    prisma.$on('query', event => { queries.push(event.query) })
    const app = Fastify()
    const deps = { ...commsRouteDeps(fixture, memberId), prisma, personDisplays: createLivePersonDisplayResolver() }
    registerCustomerCommsSenderRoutes(app, deps)
    registerThreadMessageReadRoute(app, deps)
    try {
      const contact = await prisma.commsContact.create({ data: { organizationId, teamId } })
      const identity = await prisma.commsContactIdentity.create({ data: {
        organizationId, teamId, contactId: contact.id, provider: 'email', senderKey: 'customer@example.test',
        firstSeenAt: new Date(), lastSeenAt: new Date(),
      } })
      await prisma.commsStream.update({ where: { id: streamId }, data: { identityId: identity.id } })
      const room = await prisma.channel.create({ data: {
        organizationId, teamId, label: 'Test activity', slug: randomUUID(),
        systemChannelType: 'client_channel', visibility: 'private',
      } })
      await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { roomChannelId: room.id } })
      const threads = [randomUUID(), randomUUID(), randomUUID()]
      await prisma.thread.createMany({ data: threads.map(id => ({ id, channelId: room.id })) })
      const first = threads[0]!, second = threads[1]!, unrelated = threads[2]!
      await prisma.commsConversation.update({ where: { id: conversationId }, data: { agentThreadId: first } })
      const other = await prisma.commsConversation.create({ data: {
        organizationId, topic: 'Other subject', state: 'resolved', agentThreadId: second,
      } })
      await prisma.commsStream.create({ data: {
        endpointId, identityId: identity.id, externalStreamId: randomUUID(), customerAddress: identity.senderKey,
        conversations: { create: { conversationId: other.id } },
      } })
      const rows = Array.from({ length: 44 }, (_, index) => ({
        threadId: first, role: 'user' as const, userId: memberId, content: 'Activity ' + index,
        createdAt: new Date(Date.UTC(2026, 9, 1, 10, index)), clientMessageId: randomUUID(),
      }))
      await prisma.message.createMany({ data: rows })
      await prisma.message.create({ data: {
        threadId: second, role: 'user', userId: fixture.outsiderId, content: 'private message',
        basisScopes: { create: { organizationId, scopeType: 'user', scopeId: fixture.outsiderId } },
      } })
      await prisma.message.create({ data: {
        threadId: unrelated, role: 'user', userId: memberId, content: 'different sender',
      } })

      const viewer = actor(organizationId, memberId)
      const orderedIds = [other.id, randomUUID(), conversationId]
      queries.length = 0
      const sources = await loadCommsConversationAccesses(prisma, viewer, orderedIds)
      assert.deepEqual(sources.map(row => row?.conversation.id), [other.id, undefined, conversationId])
      assert.equal(queries.filter(query => query.includes('FROM "public"."comms_conversations"')).length, 1)

      const base = `/api/v1/comms/conversations/${conversationId}/sender/activity?identityId=${identity.id}`
      const batch = (ids: string[], extra = '') => app.inject({ url: base + '&threadIds=' + ids.join(',') + extra })
      const single = async (id: string) => {
        const response = await app.inject({ url: `/api/v1/messaging/threads/${id}/messages` })
        assert.equal(response.statusCode, 200, response.body)
        return response.json()
      }
      const firstPage = await single(first)
      const secondPage = await single(second)
      assert.equal(firstPage.data.length, 40)
      assert(firstPage.meta.nextCursor)
      assert.equal(firstPage.data.at(-1).clientMessageId, rows.at(-1)!.clientMessageId)
      assert.equal(secondPage.data[0].restricted, true)
      queries.length = 0
      const response = await batch([second, unrelated, first, randomUUID()])
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.headers['cache-control'], 'private, no-store')
      assert.doesNotMatch(response.body, /private message|different sender/)
      const pages: { threadId: string; page: unknown }[] = response.json().data.pages
      assert.equal(pages.length, 2)
      assert.deepEqual(pages.find(row => row.threadId === first)?.page, firstPage)
      assert.deepEqual(pages.find(row => row.threadId === second)?.page, secondPage)
      assert.equal(queries.filter(query => query.includes('FROM "public"."threads"')
        && query.includes(' IN (')).length > 0, true)
      assert.equal((await batch([first, first])).statusCode, 400)
      assert.equal((await batch(Array.from({ length: 21 }, () => randomUUID()))).statusCode, 400)
      assert.equal((await batch([first], '&endpointId=' + randomUUID())).statusCode, 404)

      await prisma.channel.update({ where: { id: room.id }, data: { deletedAt: new Date() } })
      const revoked = await batch([first, second])
      assert.equal(revoked.statusCode, 200)
      assert.deepEqual(revoked.json().data.pages, [])
      await prisma.teamMember.deleteMany({ where: { teamId, userId: memberId } })
      assert.equal((await batch([first])).statusCode, 404)
    } finally {
      await app.close()
      await prisma.$disconnect()
    }
  })
})
