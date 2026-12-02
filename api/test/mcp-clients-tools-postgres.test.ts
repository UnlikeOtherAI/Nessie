import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AgentAccessScope } from '@prisma/client'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createLivePersonDisplayResolver, prepareOutboxItems } from '@nessie/team-admin'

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
    personDisplays: createLivePersonDisplayResolver(),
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

test('newsletter delivery tools require the standalone send grant', async () => {
  const newsletter = nessieMcpTools().filter((tool) =>
    /^nessie_newsletter_campaign_(send|schedule|test_send|resend|resume)$/.test(tool.name))
  assert.equal(newsletter.length, 5)
  const context = { scopes: ['clients_read', 'clients_write'] } as McpToolContext
  for (const tool of newsletter) {
    assert.equal(tool.effect, 'write', tool.name)
    await assert.rejects(tool.run(context, {}), (error) =>
      error instanceof McpScopeError && error.required === 'clients_send', tool.name)
  }
})

test('newsletter settings only accept the challenge provider and public site key', () => {
  const tool = nessieMcpTools().find((entry) => entry.name === 'nessie_newsletter_settings_update')
  const patch = tool?.inputSchema.patch
  assert.ok(patch)
  const challenge = { provider: 'turnstile', siteKey: 'fixture-site-key' }
  assert.equal(patch.safeParse({ challenge }).success, true)
  assert.equal(patch.safeParse({ challenge: { ...challenge, secret: 'fixture-value' } }).success, false)
})

databaseTest('MCP can edit and schedule Outbox email with the selected team’s mailbox and recipients', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  const organizationId = fixture.org.id
  const userId = fixture.me.id
  const teamId = fixture.teamA.id
  const sender = async (endpoint: typeof fixture.emailA, granted: boolean) => {
    const mailbox = await prisma.mailboxConnection.create({ data: {
      address: endpoint.address, organizationId, teamId: endpoint.teamId, label: endpoint.label,
      username: endpoint.address, imapHost: 'imap.example.test', imapPort: 993,
      smtpHost: 'smtp.example.test', smtpPort: 587, status: 'active',
    } })
    await prisma.commsEndpoint.update({ where: { id: endpoint.id },
      data: { mailboxConnectionId: mailbox.id, status: 'active' } })
    if (granted) await prisma.commsEndpointGrant.create({ data: {
      endpointId: endpoint.id, grantedByUserId: userId, role: 'responder', userId,
    } })
  }
  const original = await prisma.commsEndpoint.create({ data: {
    address: 'original@example.test', externalAccountId: 'original', label: 'Original',
    organizationId, provider: 'email', status: 'active', teamId,
  } })
  await sender(original, false)
  await sender(fixture.emailA, true)
  await sender(fixture.emailB, true)
  const agent = await prisma.agent.create({ data: { name: 'Help', organizationId } })
  const prepared = await prisma.$transaction((tx) => prepareOutboxItems(tx, {
    agentId: agent.id, channel: 'email', endpointId: original.id, organizationId, teamId,
    messages: [{ body: 'Hello', subject: 'Tasting', reason: 'Requested.', to: { address: 'original@example.test',
      name: 'Sarah' } }], request: { title: 'Tasting' }, requestedByUserId: userId, now: new Date(),
    runId: null, threadId: null,
  }))
  const itemId = prepared.created[0]!.id
  const edit = await connect(fixture, ['clients_read', 'clients_write'])
  const send = await connect(fixture, ['clients_read', 'clients_send'])
  t.after(async () => {
    await edit.close()
    await send.close()
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `outbox-send:${itemId}:` } } })
    await fixture.cleanup()
    await prisma.$disconnect()
  })
  const accountList = await edit.call('nessie_clients_outbox_email_senders_list')
  assert.deepEqual(accountList.payload.senders.map((entry: { id: string }) => entry.id), [fixture.emailA.id])
  const args = { itemId, expectedRevision: 0, to: ['sarah@example.test', 'jo@example.test'], cc: ['copy@example.test'] }
  const blocked = await edit.call('nessie_clients_outbox_email_update', { ...args, endpointId: fixture.emailB.id })
  assert.equal(blocked.payload.code, 'OUTBOX_SENDER_UNAVAILABLE')
  const saved = await edit.call('nessie_clients_outbox_email_update', { ...args, endpointId: fixture.emailA.id })
  assert.equal(saved.isError, false, JSON.stringify(saved.payload))
  assert.equal(saved.payload.from, fixture.emailA.address)
  assert.equal(saved.payload.message.to, args.to.join(', '))
  assert.equal(saved.payload.message.cc, args.cc[0])
  const requestPage = await edit.call('nessie_clients_outbox_list', { request: prepared.request.id })
  assert.deepEqual(requestPage.payload.items.map((item: { id: string }) => item.id), [itemId])
  const history = await edit.call('nessie_clients_outbox_list', { itemId, history: true })
  assert.equal(history.isError, false, JSON.stringify(history.payload))
  assert.equal(history.payload.versions[0].version, 1)
  assert.equal(history.payload.versions[0].body, undefined)
  const prior = await edit.call('nessie_clients_outbox_list', { itemId, version: 1 })
  assert.equal(prior.payload.to, 'original@example.test')
  assert.equal(prior.payload.body, 'Hello')
  const reviewed = {
    itemId, expectedRevision: saved.payload.revision, sendAt: new Date(Date.now() + 60_000).toISOString(),
  }
  assert.equal((await edit.call('nessie_clients_outbox_email_send', reviewed)).payload.scope, 'clients_send')
  const scheduled = await send.call('nessie_clients_outbox_email_send', reviewed)
  assert.equal(scheduled.isError, false, JSON.stringify(scheduled.payload))
  assert.equal(scheduled.payload.status, 'scheduled')
  assert.equal(scheduled.payload.message.cc, args.cc[0])
})

// A connected email account's settings, as its page offers them: a program may
// read and rename it and change how it signs in on the servers it already
// uses, and can never name a password or another mail server.
databaseTest('a program edits an email account in place and can never move its password', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  t.after(async () => { await fixture.cleanup(); await prisma.$disconnect() })
  const organizationId = fixture.org.id
  const mailbox = (data: { address: string; label: string; ownerUserId: string }) =>
    prisma.mailboxConnection.create({ data: { ...data, organizationId, username: data.address,
      imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 587 } })
  const mine = await mailbox({ address: 'me@example.test', label: 'Work mail', ownerUserId: fixture.me.id })
  const theirs = await mailbox({ address: 'mate@example.test', label: 'Mate', ownerUserId: fixture.mate.id })
  const client = await connect(fixture, ['clients_read', 'clients_write'])
  const reader = await connect(fixture, ['clients_read'])
  t.after(async () => { await client.close(); await reader.close() })

  const listed = await client.call('nessie_clients_mailbox_list')
  assert.deepEqual(listed.payload.connections.map((row: { id: string }) => row.id), [mine.id],
    'a colleague’s own mailbox is nobody else’s to list')
  assert.equal((await client.call('nessie_clients_mailbox_get', { mailboxConnectionId: mine.id })).payload.label,
    'Work mail')
  assert.equal((await client.call('nessie_clients_mailbox_get', { mailboxConnectionId: theirs.id })).payload.code,
    'CONNECTION_NOT_FOUND')

  const renamed = await client.call('nessie_clients_mailbox_update', { mailboxConnectionId: mine.id, label: 'Front desk' })
  assert.equal(renamed.isError, false)
  assert.equal(renamed.payload.label, 'Front desk')
  assert.equal(JSON.stringify(renamed.payload).includes('password'), false)
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { resourceId: mine.id, action: 'mailbox.connection.updated' } })
  assert.deepEqual((audit.metadata as { changed: string[] }).changed, ['label'], 'which field changed, never a value')

  // A password or a mail server is not a field a program has: the call is refused before any service runs.
  for (const forbidden of [{ password: 'guess' }, { imapHost: 'mail.elsewhere.test' }, { smtpHost: 'smtp.elsewhere.test' },
    { address: 'other@example.test' }]) {
    const refused = await client.call('nessie_clients_mailbox_update', { mailboxConnectionId: mine.id, ...forbidden })
    assert.ok(refused.isError || typeof refused.payload.code === 'string', JSON.stringify(forbidden))
  }
  assert.equal((await client.call('nessie_clients_mailbox_update', { mailboxConnectionId: mine.id })).payload.code,
    'NOTHING_TO_CHANGE')
  assert.equal((await client.call('nessie_clients_mailbox_update',
    { mailboxConnectionId: theirs.id, label: 'Mine now' })).payload.code, 'CONNECTION_NOT_FOUND')
  const readOnly = await reader.call('nessie_clients_mailbox_update', { mailboxConnectionId: mine.id, label: 'Read only' })
  assert.ok(readOnly.isError || typeof readOnly.payload.code === 'string', 'a read-only program changes nothing')
  const stored = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: mine.id } })
  assert.deepEqual([stored.label, stored.imapHost, stored.smtpHost, stored.address],
    ['Front desk', 'imap.example.test', 'smtp.example.test', 'me@example.test'])

  // The account page's own settings, read and saved through the same functions.
  const accountId = `mailbox:${mine.id}`
  const cadence = await client.call('nessie_clients_mail_account_sync_set', { accountId, pollIntervalMinutes: 30 })
  assert.equal(cadence.payload.pollIntervalMinutes, 30)
  assert.equal((await client.call('nessie_clients_mail_account_sync_get', { accountId })).payload.pollIntervalMinutes, 30)
  assert.equal((await client.call('nessie_clients_mail_account_sync_get',
    { accountId: `mailbox:${theirs.id}` })).payload.code, 'ACCOUNT_NOT_FOUND')
})

test('customer messages, calls, SMS purchases and paid settlement require clients_send', async () => {
  // Run every tool without clients_send. Other tools fail later on the empty context.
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
    ['nessie_clients_conversation_automation_resume',
      'nessie_clients_email_start', 'nessie_clients_outbox_email_send', 'nessie_clients_outbox_sms_send',
      'nessie_clients_outreach_resume', 'nessie_clients_outreach_send',
      'nessie_clients_phone_call_place', 'nessie_clients_phone_call_transfer',
      'nessie_clients_reply_send', 'nessie_clients_sms_number_prepaid_reconcile', 'nessie_clients_sms_number_prepaid_set',
      'nessie_clients_sms_number_purchase',
      'nessie_clients_sms_payment_continue', 'nessie_clients_sms_start',
      'nessie_clients_telephone_profile_verification_start',
      'nessie_newsletter_campaign_resend', 'nessie_newsletter_campaign_resume',
      'nessie_newsletter_campaign_schedule', 'nessie_newsletter_campaign_send',
      'nessie_newsletter_campaign_test_send', 'nessie_newsletter_signup_resend'])
})

test('a program is never Meta’s human agent', () => {
  const runtime = createMcpClientsRuntime(deps(null as never), {
    meta: { client: {}, config: { humanAgentTag: true } } as never,
    sms: null,
    stages: {} as never,
  })
  assert.equal(runtime.send.meta?.humanAgentTag, false)
})
