import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AgentAccessScope } from '@prisma/client'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import type { RouteDeps } from '../src/routes/types.js'

import { createOverviewFixture, overviewActor, type OverviewFixture } from './comms-overview-fixture.js'

// Clients over MCP: a program lent a person's account reads and changes the
// inbox exactly as that person can, and messaging a customer is its own
// permission.
const databaseTest = process.env.DATABASE_URL ? test : test.skip

const deps = (prisma: PrismaClient) => ({
  authSecret: 'isolated-test-auth-secret',
  config: { integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
  encryptionKeyRing: 'isolated-test-encryption-key',
  fileService: null,
  prisma,
  sharedModelClient: null,
}) as unknown as RouteDeps

const connect = async (fixture: OverviewFixture, scopes: AgentAccessScope[]) => {
  const context = {
    actorContext: overviewActor(fixture.org.id, fixture.me.id),
    clients: createMcpClientsRuntime(deps(fixture.prisma), {
      meta: null, sms: null, stages: commsStagesReaderFor(deps(fixture.prisma)),
    }),
    prisma: fixture.prisma,
    scopes,
  } as unknown as McpToolContext
  const server = buildNessieMcpServer({ contextIn: async () => ({ context }), teams: [] })
  const client = new Client({ name: 'clients-test', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service)
  await client.connect(caller)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ arguments: args, name })
    return {
      isError: Boolean(result.isError),
      payload: JSON.parse((result.content as { text: string }[])[0]!.text),
    }
  }
  return { call, close: async () => { await client.close(); await server.close() } }
}

databaseTest('a program reads and works the inbox as its person, inside their team', async () => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  // The person handles the help mailbox, as a responder grant says.
  await prisma.commsEndpointGrant.create({
    data: { endpointId: fixture.emailA.id, grantedByUserId: fixture.me.id, role: 'responder', userId: fixture.me.id },
  })
  const session = await connect(fixture, ['clients_read', 'clients_write'])
  try {
    const listed = await session.call('nessie_clients_conversation_list', { view: 'all' })
    assert.equal(listed.isError, false, JSON.stringify(listed.payload))
    const ids = listed.payload.conversations.map((row: { id: string }) => row.id)
    assert.ok(ids.includes(fixture.ids.mineOldest), 'their own conversation is listed')
    assert.ok(!ids.includes(fixture.ids.hidden), 'another team’s is not')

    const hidden = await session.call('nessie_clients_conversation_get', { conversationId: fixture.ids.hidden })
    assert.equal(hidden.payload.code, 'NOT_FOUND')

    const read = await session.call('nessie_clients_conversation_get', { conversationId: fixture.ids.mineOldest })
    assert.equal(read.isError, false, JSON.stringify(read.payload))
    assert.equal(read.payload.conversation.permissions.canNote, true)
    assert.equal(read.payload.conversation.streams[0].provider, 'email')
    const unread = await prisma.commsConversationRead.count({ where: { conversationId: fixture.ids.mineOldest } })
    assert.equal(unread, 0, 'a program reading it does not mark it read for the person')

    const note = await session.call('nessie_clients_note_add', {
      body: 'Left by the program.', conversationId: fixture.ids.mineOldest,
    })
    assert.equal(note.isError, false, JSON.stringify(note.payload))
    const withNote = await session.call('nessie_clients_conversation_get', { conversationId: fixture.ids.mineOldest })
    assert.ok(withNote.payload.messages.some((message: { kind: string; body: string }) =>
      message.kind === 'note' && message.body === 'Left by the program.'))

    const revision = (await session.call('nessie_clients_conversation_get', { conversationId: fixture.ids.inactive }))
      .payload.conversation.revision
    const claimed = await session.call('nessie_clients_conversation_claim', {
      conversationId: fixture.ids.inactive, expectedRevision: revision,
    })
    assert.deepEqual(claimed.payload, { revision: revision + 1 })
    const stale = await session.call('nessie_clients_conversation_claim', {
      conversationId: fixture.ids.inactive, expectedRevision: revision,
    })
    assert.equal(stale.payload.code, 'CONVERSATION_CHANGED', 'a change to what it did not read is refused')

    const waiting = await session.call('nessie_clients_conversation_update', {
      conversationId: fixture.ids.mineOldest,
      expectedRevision: read.payload.conversation.revision,
      state: 'waiting_on_customer',
    })
    assert.equal(waiting.payload.code, 'REPLY_REQUIRED', 'the inbox’s own rules, in its own words')

    const send = await session.call('nessie_clients_reply_send', {
      body: 'Hello',
      conversationId: fixture.ids.mineOldest,
      expectedRevision: 1,
      expectedSendFenceRevision: 1,
      inReplyToMessageId: fixture.ids.mineOldest,
      streamId: read.payload.conversation.streams[0].id,
    })
    assert.equal(send.isError, true)
    assert.equal(send.payload.scope, 'clients_send', 'changing Clients does not include messaging a customer')
  } finally {
    await session.close()
    await fixture.cleanup()
    await prisma.$disconnect()
  }
})

test('newsletters are prepared, never sent, from a program', () => {
  const newsletter = nessieMcpTools().map((tool) => tool.name).filter((name) => name.startsWith('nessie_newsletter_'))
  assert.ok(newsletter.length > 0)
  for (const name of newsletter) {
    assert.doesNotMatch(name, /send|schedule|test|resend|delete/, `${name} would do what only a person may`)
  }
})

test('every message to a customer needs clients_send, and nothing else does', async () => {
  // Every tool, run with every scope but that one: exactly the three ways of
  // messaging a customer or continuing an outgoing batch stop on it. Other tools fail later on the empty context.
  const held = (['boards_read', 'boards_write', 'documents_read', 'documents_write', 'clients_read',
    'clients_write'] as AgentAccessScope[])
  const needSend: string[] = []
  for (const tool of nessieMcpTools()) {
    try {
      await tool.run({ scopes: held } as unknown as McpToolContext, {})
    } catch (error) {
      if (error instanceof McpScopeError && error.required === 'clients_send') needSend.push(tool.name)
    }
  }
  assert.deepEqual(needSend.sort(),
    ['nessie_clients_email_start', 'nessie_clients_outreach_resume', 'nessie_clients_outreach_send',
      'nessie_clients_reply_send', 'nessie_clients_sms_start'])
})

test('a program is never Meta’s human agent', () => {
  const runtime = createMcpClientsRuntime(deps(null as never), {
    meta: { client: {}, config: { humanAgentTag: true } } as never,
    sms: null,
    stages: {} as never,
  })
  assert.equal(runtime.send.meta?.humanAgentTag, false)
})
