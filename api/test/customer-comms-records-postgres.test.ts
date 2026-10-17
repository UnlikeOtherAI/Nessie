import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify, { type FastifyInstance } from 'fastify'

import { importCommsMetaEvents } from '@nessie/team-admin'

import { registerCommsContactRoutes } from '../src/routes/comms/contacts.js'
import { registerCommsOverviewRoutes } from '../src/routes/comms/overview.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import { registerCustomerCommsEndpointRoutes } from '../src/routes/customer-comms-endpoints.js'
import { registerCustomerCommsMessageRoutes } from '../src/routes/customer-comms-messages.js'
import type { RouteDeps } from '../src/routes/types.js'

import { type CommsFixture, commsRouteDeps, withFixture } from './comms-fixture.js'
import {
  fakeMetaRuntime,
  graphId,
  metaRouteDeps,
  withMetaFixture,
  type MetaFixture,
} from './comms-meta-fixture.js'

/*
 * Every field the Facebook and Instagram contract added to an existing Clients
 * record carries a Zod default for the blue-green reader. That default would
 * also hide a route that forgot the field, so these tests read the raw JSON a
 * route sends — never a parsed copy — and require each new field to be present
 * with its real value for an email channel.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

type Json = Record<string, unknown>

const withApp = async (
  fixture: CommsFixture,
  register: Array<(app: FastifyInstance, deps: ReturnType<typeof commsRouteDeps>) => void>,
  run: (get: (url: string) => Promise<Json>) => Promise<void>,
) => {
  const app = Fastify()
  const deps = commsRouteDeps(fixture, fixture.memberId)
  for (const route of register) route(app, deps)
  try {
    await run(async (url) => {
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 200, response.body)
      return (response.json() as { data: Json }).data
    })
  } finally {
    await app.close()
  }
}

/** The named fields, each required to be present on the wire. */
const sent = (record: unknown, keys: string[]): Json => {
  const object = record as Json
  for (const key of keys) {
    assert.ok(Object.hasOwn(object, key), `the route sends ${key}`)
  }
  return Object.fromEntries(keys.map((key) => [key, object[key]]))
}

const ENDPOINT_FIELDS = [
  'provider', 'repliesEnabled', 'canDisconnect', 'canManageAgents', 'connection', 'roomChannelId',
]
const SUMMARY_FIELDS = ['provider', 'customerLabel', 'pictureUrl', 'automation']
const STREAM_FIELDS = ['provider', 'customerDisplayName', 'replyWindow', 'replyLimit']
const MESSAGE_FIELDS = ['authorKind', 'attachments', 'deletedByCustomer', 'deliveryErrorCode']
const labelOnly = (kind: string) => ({
  kind, id: null, name: null, contentType: null, sizeBytes: null, downloadUrl: null,
  thumbnailUrl: null, width: null, height: null, fetch: null,
})
const AUTOMATION_OFF = {
  state: 'off', agent: null, mode: null, detail: null, activity: null, canResume: false,
}

databaseTest('GET /api/comms/endpoints sends every new endpoint field for email', async () => {
  await withFixture(async (fixture) => {
    await withApp(fixture, [registerCustomerCommsEndpointRoutes], async (get) => {
      const readOnly = (await get('/api/comms/endpoints')).endpoints as Json[]
      assert.deepEqual(sent(readOnly[0], ENDPOINT_FIELDS), {
        provider: 'email',
        repliesEnabled: false,
        canDisconnect: false,
        canManageAgents: false,
        connection: null,
        roomChannelId: null,
      })
      await fixture.prisma.commsEndpoint.update({
        where: { id: fixture.endpointId }, data: { status: 'active' },
      })
      const active = (await get('/api/comms/endpoints')).endpoints as Json[]
      assert.equal(sent(active[0], ENDPOINT_FIELDS).repliesEnabled, true, 'replies follow the status')
    })
  })
})

databaseTest('conversation routes send every new summary and stream field for email', async () => {
  await withFixture(async (fixture) => {
    const routes = [registerCustomerCommsConversationRoutes]
    await withApp(fixture, routes, async (get) => {
      const list = (await get('/api/comms/conversations')).conversations as Json[]
      assert.deepEqual(sent(list[0], SUMMARY_FIELDS), {
        provider: 'email',
        customerLabel: 'customer@example.test',
        pictureUrl: null,
        automation: AUTOMATION_OFF,
      })

      await fixture.prisma.commsStream.update({
        where: { id: fixture.streamId }, data: { customerDisplayName: 'Dana Whitfield' },
      })
      const detail = (await get(`/api/comms/conversations/${fixture.conversationId}`))
        .conversation as Json
      assert.deepEqual(sent(detail, SUMMARY_FIELDS), {
        provider: 'email',
        customerLabel: 'Dana Whitfield',
        pictureUrl: null,
        automation: AUTOMATION_OFF,
      }, 'the customer label is the display name once it is known')
      assert.deepEqual(sent((detail.streams as Json[])[0], STREAM_FIELDS), {
        provider: 'email',
        customerDisplayName: 'Dana Whitfield',
        replyWindow: { state: 'none', closesAt: null, extended: false },
        replyLimit: null,
      })
    })
  })
})

databaseTest('a stored customer picture is sent as its thumbnail on the row, the detail, the queue and the contact', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, teamId } = fixture
    const picture = await prisma.attachment.create({ data: {
      organizationId, kind: 'image', mime: 'image/jpeg', filename: 'customer-picture.jpg',
      sizeBytes: 2048n, storageKey: `${organizationId}/customer-picture`,
    } })
    const contact = await prisma.commsContact.create({ data: { organizationId, teamId } })
    const seenAt = new Date()
    const identity = await prisma.commsContactIdentity.create({ data: {
      organizationId, teamId, contactId: contact.id, provider: 'email', senderKey: 'customer@example.test',
      firstSeenAt: seenAt, lastSeenAt: seenAt,
    } })
    await prisma.commsStream.update({
      where: { id: fixture.streamId },
      data: { identityId: identity.id, customerPictureAttachmentId: picture.id },
    })
    await prisma.commsConversation.update({
      where: { id: fixture.conversationId }, data: { state: 'needs_reply', oldestNeedsReplyAt: seenAt },
    })
    const thumbnail = `/api/attachments/${picture.id}/thumbnail`
    const routes = [registerCustomerCommsConversationRoutes, registerCommsOverviewRoutes, registerCommsContactRoutes]
    await withApp(fixture, routes, async (get) => {
      const list = (await get('/api/comms/conversations')).conversations as Json[]
      assert.equal(sent(list[0], ['pictureUrl']).pictureUrl, thumbnail)
      const detail = (await get(`/api/comms/conversations/${fixture.conversationId}`)).conversation as Json
      assert.equal(sent(detail, ['pictureUrl']).pictureUrl, thumbnail)
      assert.equal(sent(detail.contact, ['pictureUrl']).pictureUrl, thumbnail, 'the customer panel')
      const queue = (await get('/api/comms/overview/queue?tab=open')).rows as Json[]
      assert.equal(sent(queue[0], ['pictureUrl']).pictureUrl, thumbnail)
      const contacts = (await get('/api/comms/contacts')).rows as Json[]
      assert.equal(sent(contacts[0], ['pictureUrl']).pictureUrl, thumbnail)
    })
  })
})

databaseTest('message records say who wrote them, what came with them and how they failed', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, conversationId, streamId } = fixture
    await prisma.teamMember.create({ data: { teamId: fixture.teamId, userId: fixture.outsiderId } })
    const agent = await prisma.agent.create({ data: { name: 'Juno', organizationId } })
    const at = (minute: number) => new Date(Date.UTC(2026, 8, 28, 10, minute))
    const inbound = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', occurredAt: at(0),
      providerMessageId: 'inbound-photo',
      body: 'Dobrý den, posílám fotku poškozenýho balíku 📦 — prosím o vrácení peněz',
      attachmentSummary: [{ kind: 'image' }, { kind: 'audio' }],
    } })
    const unsent = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', occurredAt: at(1),
      providerMessageId: 'inbound-unsent', body: '', providerDeletedAt: at(2),
    } })
    const person = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', occurredAt: at(3),
      body: 'Omlouváme se, posíláme náhradu.', authorUserId: fixture.outsiderId, deliveryState: 'sent',
    } })
    const outside = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', occurredAt: at(4),
      body: 'Sent from the phone app', authorLabel: 'Help', deliveryState: 'failed',
      deliveryErrorCode: 'RECIPIENT_UNAVAILABLE',
    } })
    const agentNote = await prisma.commsMessage.create({ data: {
      conversationId, kind: 'note', occurredAt: at(5),
      body: 'Customer wants a refund for order 1182', authorAgentId: agent.id,
    } })
    const expected = new Map<string, Json>([
      [inbound.id, {
        authorKind: 'customer',
        // A row from before files were kept: its kinds, with no file behind them.
        attachments: [labelOnly('image'), labelOnly('audio')],
        deletedByCustomer: false,
        deliveryErrorCode: null,
      }],
      [unsent.id, {
        authorKind: 'customer', attachments: [], deletedByCustomer: true, deliveryErrorCode: null,
      }],
      [person.id, {
        authorKind: 'person', attachments: [], deletedByCustomer: false, deliveryErrorCode: null,
      }],
      [outside.id, {
        authorKind: 'provider',
        attachments: [],
        deletedByCustomer: false,
        deliveryErrorCode: 'RECIPIENT_UNAVAILABLE',
      }],
      [agentNote.id, {
        authorKind: 'agent', attachments: [], deletedByCustomer: false, deliveryErrorCode: null,
      }],
    ])
    const check = (messages: Json[]) => {
      assert.equal(messages.length, expected.size)
      for (const message of messages) {
        assert.deepEqual(sent(message, MESSAGE_FIELDS), expected.get(message.id as string))
      }
      assert.equal(messages.find((message) => message.id === agentNote.id)?.authorLabel, 'Juno')
    }
    const routes = [registerCustomerCommsConversationRoutes, registerCustomerCommsMessageRoutes]
    await withApp(fixture, routes, async (get) => {
      check((await get(`/api/comms/conversations/${conversationId}`)).messages as Json[])
      check((await get(`/api/comms/conversations/${conversationId}/messages`)).messages as Json[])
      const author = (await get(`/api/comms/conversations/${conversationId}/messages`)).messages as Json[]
      assert.equal(author.find((message) => message.id === person.id)?.authorLabel, 'Other member')
      await prisma.teamMember.deleteMany({ where: { teamId: fixture.teamId, userId: fixture.outsiderId } })
      const afterRemoval = (await get(`/api/comms/conversations/${conversationId}/messages`)).messages as Json[]
      assert.ok(afterRemoval.some((message) => message.id === person.id), 'historical author ID remains')
      assert.equal(afterRemoval.find((message) => message.id === person.id)?.authorLabel, null,
        'a former team member does not keep a copied profile label')
    })
  })
})

const withMetaApp = async (
  fixture: MetaFixture,
  register: (app: FastifyInstance, deps: RouteDeps) => void,
  run: (get: (url: string) => Promise<Json>) => Promise<void>,
) => {
  const app = Fastify()
  register(app, metaRouteDeps(fixture, fixture.memberId))
  try {
    await run(async (url) => {
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 200, response.body)
      return (response.json() as { data: Json }).data
    })
  } finally {
    await app.close()
  }
}

databaseTest('GET /api/comms/endpoints sends every Meta endpoint field with its real value', async () => {
  await withMetaFixture(async (fixture) => {
    await fixture.prisma.commsEndpoint.update({
      where: { id: fixture.instagramEndpointId }, data: { status: 'read_only' },
    })
    await withMetaApp(fixture, registerCustomerCommsEndpointRoutes, async (get) => {
      const endpoints = new Map(((await get('/api/comms/endpoints')).endpoints as Json[])
        .map((endpoint) => [endpoint.id, endpoint]))
      const connection = { status: 'active', lastVerifiedAt: '2026-09-28T09:00:00.000Z' }
      assert.deepEqual(sent(endpoints.get(fixture.facebookEndpointId), ENDPOINT_FIELDS), {
        provider: 'facebook', repliesEnabled: true, canDisconnect: true, canManageAgents: true,
        connection, roomChannelId: null,
      })
      assert.deepEqual(sent(endpoints.get(fixture.instagramEndpointId), ENDPOINT_FIELDS), {
        provider: 'instagram', repliesEnabled: false, canDisconnect: true, canManageAgents: true,
        connection, roomChannelId: null,
      })
      const facebook = endpoints.get(fixture.facebookEndpointId)!
      assert.deepEqual([facebook.canReply, facebook.canSync, facebook.health], [true, true, 'healthy'])
      await fixture.prisma.commsMetaPageConnection.update({
        where: { id: fixture.connectionId }, data: { status: 'needs_reauthorization' },
      })
      await fixture.prisma.commsEndpoint.update({
        where: { id: fixture.facebookEndpointId }, data: { status: 'disconnected' },
      })
      const refused = new Map(((await get('/api/comms/endpoints')).endpoints as Json[])
        .map((endpoint) => [endpoint.id, endpoint]))
      const after = refused.get(fixture.facebookEndpointId)!
      assert.deepEqual([after.canReply, after.canManageAgents, (after.connection as Json).status],
        [false, false, 'needs_reauthorization'])
    })
  })
})

databaseTest('a Meta conversation sends its reply window and limit, open and closed', async () => {
  await withMetaFixture(async (fixture) => {
    const customerId = graphId()
    const lastInboundAt = new Date(Date.now() - 2 * 60 * 60 * 1000)
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.instagramEndpointId,
      events: [{
        provider: 'instagram', accountId: fixture.instagramAccountId, customerId, kind: 'message',
        messageId: `m_${customerId}`, text: 'ciao!! avete la tazza rossa?? ☕', attachments: [],
        occurredAt: lastInboundAt.toISOString(), metadata: null,
      }],
      mode: 'live',
    })
    const stream = await fixture.prisma.commsStream.update({
      where: { endpointId_externalStreamId: { endpointId: fixture.instagramEndpointId, externalStreamId: customerId } },
      data: { customerDisplayName: 'Giulia Rossi' },
      include: { conversations: true },
    })
    const conversationId = stream.conversations[0]!.conversationId
    const register = (app: FastifyInstance, deps: RouteDeps) =>
      registerCustomerCommsConversationRoutes(app, deps, fakeMetaRuntime())
    await withMetaApp(fixture, register, async (get) => {
      const detail = (await get(`/api/comms/conversations/${conversationId}`)).conversation as Json
      assert.deepEqual(sent(detail, SUMMARY_FIELDS), {
        provider: 'instagram', customerLabel: 'Giulia Rossi', pictureUrl: null, automation: AUTOMATION_OFF,
      })
      assert.deepEqual(sent((detail.streams as Json[])[0], STREAM_FIELDS), {
        provider: 'instagram',
        customerDisplayName: 'Giulia Rossi',
        replyWindow: {
          state: 'open',
          closesAt: new Date(lastInboundAt.getTime() + 24 * 60 * 60 * 1000).toISOString(),
          extended: false,
        },
        replyLimit: { unit: 'utf8_bytes', max: 1000 },
      })
      const found = (await get('/api/comms/conversations?search=giulia')).conversations as Json[]
      assert.deepEqual(found.map((row) => row.id), [conversationId], 'the customer is found by name')

      const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000)
      await fixture.prisma.commsMessage.updateMany({
        where: { streamId: stream.id }, data: { occurredAt: longAgo },
      })
      const closed = (await get(`/api/comms/conversations/${conversationId}`)).conversation as Json
      assert.deepEqual((closed.streams as Json[])[0]!.replyWindow, {
        state: 'closed',
        closesAt: new Date(longAgo.getTime() + 24 * 60 * 60 * 1000).toISOString(),
        extended: false,
      })
    })
  })
})
