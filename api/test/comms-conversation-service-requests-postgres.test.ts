import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { registerCommsConversationServiceRequestRoutes } from '../src/routes/comms/conversation-service-requests.js'
import { metaApp, metaRouteDeps, withMetaFixture, type MetaFixture } from './comms-meta-fixture.js'

/*
 * The service requests under an Inbox conversation's messages
 * (docs/standards/clients-services.md → "Admin surface"): the newest activity
 * of each request is its status, a request a run carries links to the run's
 * thread, and a reader who may not read the conversation is told it does not
 * exist.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const privateInputDate = '2037-07-19'
const activityTime = Date.parse('2026-11-06T12:00:00.000Z')

const requestsApp = (fixture: MetaFixture, userId: string) => {
  const app = metaApp()
  const deps = metaRouteDeps(fixture, userId)
  registerCommsConversationServiceRequestRoutes(app, {
    ...deps,
    requireActorContext: (...args: Parameters<typeof deps.requireActorContext>) => {
      const context = deps.requireActorContext(...args)
      return { ...context, tenant: { ...context.tenant, teamId: fixture.teamId } }
    },
  })
  return app
}

const seed = async (fixture: MetaFixture, inputDate = privateInputDate) => {
  const { prisma, organizationId, teamId, memberId, facebookEndpointId: endpointId } = fixture
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true } })
  const conversation = await prisma.commsConversation.create({ data: {
    organizationId, topic: 'Rezervace stolu', state: 'needs_reply',
  } })
  const stream = await prisma.commsStream.create({ data: {
    endpointId, externalStreamId: `psid-${randomUUID()}`, customerAddress: `psid-${randomUUID()}`,
    conversations: { create: { conversationId: conversation.id } },
  } })
  // What the customer wrote is the model's to read; the request carries only typed values.
  const inbound = await prisma.commsMessage.create({ data: {
    conversationId: conversation.id, streamId: stream.id, kind: 'inbound', occurredAt: new Date(),
    body: 'Dobrý den, chtěl bych stůl pro čtyři v pátek v 19:00. 金曜日の予約できますか? resrvation pls',
  } })
  const agent = await prisma.agent.create({ data: {
    organizationId, teamId, ownerUserId: memberId, visibility: 'team', name: 'Host',
  } })
  const service = await prisma.commsEndpointService.create({ data: {
    organizationId, teamId, endpointId, name: 'Book a table', procedure: 'Open the booking page and book.',
    fields: [{ name: 'Date', type: 'date', required: true }],
    capability: { kind: 'team_browser', origins: ['https://booking.example.test'] },
    effect: 'act', identity: 'sender', approval: 'ask', limits: {}, grantedByUserId: memberId,
  } })
  const channel = await prisma.channel.create({ data: {
    label: 'Harbour Books activity', organizationId, projectId: team.projectId, teamId,
    slug: `service-activity-${randomUUID().slice(0, 8)}`, type: 'standard', visibility: 'private',
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Book a table' } })
  const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: thread.id } })
  // The unique (conversation, message, service) key allows one per message; the second request is a later message's.
  const later = await prisma.commsMessage.create({ data: {
    conversationId: conversation.id, streamId: stream.id, kind: 'inbound', occurredAt: new Date(),
    body: 'and 8pm instaed?',
  } })
  const waiting = await prisma.commsServiceRequest.create({ data: {
    organizationId, teamId, endpointId, serviceId: service.id, serviceRevision: 0,
    conversationId: conversation.id, inboundMessageId: inbound.id, streamId: stream.id, agentId: agent.id,
    customerAddress: stream.customerAddress, input: { Date: inputDate }, status: 'awaiting_approval',
    createdAt: new Date(activityTime - 90_000),
  } })
  const running = await prisma.commsServiceRequest.create({ data: {
    organizationId, teamId, endpointId, serviceId: service.id, serviceRevision: 0,
    conversationId: conversation.id, inboundMessageId: later.id, streamId: stream.id, agentId: agent.id,
    customerAddress: stream.customerAddress, input: { Date: inputDate }, status: 'running', runId: run.id,
    createdAt: new Date(activityTime - 80_000),
  } })
  const activity = (requestId: string, status: string, at: number) => prisma.commsActivity.create({ data: {
    organizationId, endpointId, conversationId: conversation.id, actorAgentId: agent.id, kind: 'service_request',
    detail: { requestId, serviceId: service.id, status }, createdAt: new Date(activityTime - at),
  } })
  await activity(waiting.id, 'proposed', 60_000)
  const waitingActivity = await activity(waiting.id, 'awaiting_approval', 50_000)
  await activity(running.id, 'proposed', 40_000)
  const runningActivity = await activity(running.id, 'running', 30_000)
  return { conversation, inbound, later, service, waiting, running, thread, channel, agent,
    waitingActivity, runningActivity }
}

// Both distinct private values and values matching public timestamps stay private.
for (const inputDate of [privateInputDate, '2026-11-06']) {
  databaseTest(`a reader sees each request once with private booking date ${inputDate}`, async () => {
    await withMetaFixture(async (fixture) => {
      const seeded = await seed(fixture, inputDate)
      const app = requestsApp(fixture, fixture.memberId)
      try {
        const response = await app.inject({
          method: 'GET', url: `/api/v1/comms/conversations/${seeded.conversation.id}/service-requests`,
        })
        assert.equal(response.statusCode, 200, response.body)
        const { requests } = response.json().data as { requests: Array<Record<string, unknown>> }
        // Assert the whole public projection: no input fields may be returned,
        // while a legitimate activity timestamp may contain the booking date.
        assert.deepEqual(requests, [
          {
            requestId: seeded.waiting.id, serviceId: seeded.service.id, serviceName: 'Book a table',
            inboundMessageId: seeded.inbound.id, status: 'awaiting_approval',
            at: seeded.waitingActivity.createdAt.toISOString(),
            activity: { endpointId: fixture.facebookEndpointId, threadId: null },
          },
          {
            requestId: seeded.running.id, serviceId: seeded.service.id, serviceName: 'Book a table',
            inboundMessageId: seeded.later.id, status: 'running',
            at: seeded.runningActivity.createdAt.toISOString(),
            activity: { endpointId: fixture.facebookEndpointId, threadId: seeded.thread.id },
          },
        ])
        assert.deepEqual(requests.map((row) => row.at), [
          '2026-11-06T11:59:10.000Z', '2026-11-06T11:59:30.000Z',
        ])
        if (inputDate === privateInputDate) {
          assert.equal(JSON.stringify(requests).includes(privateInputDate), false, 'private date never leaves the request')
        }
        for (const row of requests) assert.equal(Object.hasOwn(row, 'input'), false)
      } finally {
        await app.close()
        await fixture.prisma.run.deleteMany({ where: { threadId: seeded.thread.id } })
        await fixture.prisma.channel.delete({ where: { id: seeded.channel.id } })
        await fixture.prisma.agent.delete({ where: { id: seeded.agent.id } })
      }
    })
  })
}

databaseTest('a conversation the reader may not read is not found, and one with no requests is empty', async () => {
  await withMetaFixture(async (fixture, addOrganization) => {
    const seeded = await seed(fixture)
    const other = await addOrganization()
    const stranger = requestsApp({ ...fixture, organizationId: other.organizationId, teamId: other.teamId },
      other.adminId)
    const member = requestsApp(fixture, fixture.memberId)
    try {
      const refused = await stranger.inject({
        method: 'GET', url: `/api/v1/comms/conversations/${seeded.conversation.id}/service-requests`,
      })
      assert.equal(refused.statusCode, 404, refused.body)
      const quiet = await fixture.prisma.commsConversation.create({ data: {
        organizationId: fixture.organizationId, topic: 'Quiet', state: 'needs_reply',
        streams: { create: { streamId: (await fixture.prisma.commsStream.create({ data: {
          endpointId: fixture.facebookEndpointId, externalStreamId: `psid-${randomUUID()}`,
          customerAddress: `psid-${randomUUID()}`,
        } })).id } },
      } })
      const empty = await member.inject({ method: 'GET', url: `/api/v1/comms/conversations/${quiet.id}/service-requests` })
      assert.equal(empty.statusCode, 200, empty.body)
      assert.deepEqual(empty.json().data, { requests: [] })
      const malformed = await member.inject({ method: 'GET', url: '/api/v1/comms/conversations/not-a-uuid/service-requests' })
      assert.equal(malformed.statusCode, 400)
    } finally {
      await stranger.close()
      await member.close()
      await fixture.prisma.run.deleteMany({ where: { threadId: seeded.thread.id } })
      await fixture.prisma.channel.delete({ where: { id: seeded.channel.id } })
      await fixture.prisma.agent.delete({ where: { id: seeded.agent.id } })
    }
  })
})
