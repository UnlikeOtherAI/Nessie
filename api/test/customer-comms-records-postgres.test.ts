import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify, { type FastifyInstance } from 'fastify'

import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import { registerCustomerCommsEndpointRoutes } from '../src/routes/customer-comms-endpoints.js'
import { registerCustomerCommsMessageRoutes } from '../src/routes/customer-comms-messages.js'

import { type CommsFixture, commsRouteDeps, withFixture } from './comms-fixture.js'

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
const SUMMARY_FIELDS = ['provider', 'customerLabel', 'automation']
const STREAM_FIELDS = ['provider', 'customerDisplayName', 'replyWindow', 'replyLimit']
const MESSAGE_FIELDS = ['authorKind', 'attachments', 'deletedByCustomer', 'deliveryErrorCode']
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

databaseTest('message records say who wrote them, what came with them and how they failed', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, conversationId, streamId, memberId } = fixture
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
      body: 'Omlouváme se, posíláme náhradu.', authorUserId: memberId, deliveryState: 'sent',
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
        attachments: [{ kind: 'image' }, { kind: 'audio' }],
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
    })
  })
})
