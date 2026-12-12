import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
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

const connect = async (fixture: OverviewFixture, scopes: AgentAccessScope[], agentCredentialId?: string) => {
  const actor = overviewActor(fixture.org.id, fixture.me.id)
  const context = {
    actorContext: { ...actor, actionContext: { ...actor.actionContext, agentCredentialId } },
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

test('newsletter delivery tool requires the standalone send grant', async () => {
  const newsletter = nessieMcpTools().filter((tool) => tool.name === 'nessie_newsletter_campaign_send')
  assert.equal(newsletter.length, 1)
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
  const gmail = (ownerUserId: string, teamId: string, address: string) => prisma.commsConnection.create({ data: {
    organizationId, ownerUserId, teamId, provider: 'google', providerAccountId: randomUUID(),
    externalTenantId: address, externalUserId: address, grantedScopes: ['https://www.googleapis.com/auth/gmail.send'],
  } })
  const personal = await gmail(userId, teamId, 'personal@example.test')
  await gmail(fixture.mate.id, teamId, 'colleague@example.test')
  await gmail(userId, fixture.teamB.id, 'another-team@example.test')
  const agent = await prisma.agent.create({ data: { name: 'Help', organizationId } })
  const prepared = await prisma.$transaction((tx) => prepareOutboxItems(tx, {
    agentId: agent.id, channel: 'email', endpointId: original.id, organizationId, teamId,
    messages: [{ body: 'Hello', subject: 'Tasting', reason: 'Requested.', to: { address: 'original@example.test',
      name: 'Sarah' } }], request: { title: 'Tasting' }, requestedByUserId: userId, now: new Date(),
    runId: null, threadId: null,
  }))
  const itemId = prepared.created[0]!.id
  const edit = await connect(fixture, ['clients_read', 'clients_write'], randomUUID())
  const send = await connect(fixture, ['clients_read', 'clients_send'], randomUUID())
  t.after(async () => {
    await edit.close()
    await send.close()
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `outbox-send:${itemId}:` } } })
    await prisma.commsConnection.deleteMany({ where: { organizationId } })
    await fixture.cleanup()
    await prisma.$disconnect()
  })
  const accountList = await edit.call('nessie_clients_outbox_email_senders_list')
  assert.equal(accountList.isError, false, JSON.stringify(accountList.payload))
  const senders: { id: string; address: string; privateMailbox: boolean }[] = accountList.payload.senders
  assert.deepEqual(senders.filter(entry => !entry.privateMailbox).map(entry => entry.id), [fixture.emailA.id])
  assert.deepEqual(senders.filter(entry => entry.privateMailbox).map(entry => entry.address), [personal.externalUserId])
  const privateSender = senders.find(entry => entry.privateMailbox)!
  assert.equal((await edit.call('nessie_mail_accounts_list')).payload.scope, 'mail_read')
  const args = { itemId, expectedRevision: 0, to: ['sarah@example.test', 'jo@example.test'], cc: ['copy@example.test'] }
  const blocked = await edit.call('nessie_clients_outbox_update', { ...args, endpointId: fixture.emailB.id })
  assert.equal(blocked.payload.code, 'OUTBOX_SENDER_UNAVAILABLE')
  const saved = await edit.call('nessie_clients_outbox_update', { ...args, endpointId: fixture.emailA.id })
  assert.equal(saved.isError, false, JSON.stringify(saved.payload))
  assert.equal(saved.payload.from, fixture.emailA.address)
  assert.equal(saved.payload.message.to, args.to.join(', '))
  assert.equal(saved.payload.message.cc, args.cc[0])
  const requestPage = await edit.call('nessie_clients_outbox_list', { request: prepared.request.id })
  assert.deepEqual(requestPage.payload.items.map((item: { id: string }) => item.id), [itemId])
  const history = await edit.call('nessie_clients_outbox_get', { itemId, history: true })
  assert.equal(history.isError, false, JSON.stringify(history.payload))
  assert.equal(history.payload.versions[0].version, 1)
  assert.equal(history.payload.versions[0].body, undefined)
  const prior = await edit.call('nessie_clients_outbox_get', { itemId, version: 1 })
  assert.equal(prior.payload.to, 'original@example.test')
  assert.equal(prior.payload.body, 'Hello')
  const reviewed = {
    channel: 'email', itemId, expectedRevision: saved.payload.revision, sendAt: new Date(Date.now() + 60_000).toISOString(),
  }
  assert.equal((await edit.call('nessie_clients_outbox_send', reviewed)).payload.scope, 'clients_send')
  const scheduled = await send.call('nessie_clients_outbox_send', reviewed)
  assert.equal(scheduled.isError, false, JSON.stringify(scheduled.payload))
  assert.equal(scheduled.payload.status, 'scheduled')
  assert.equal(scheduled.payload.message.cc, args.cc[0])
  const unscheduled = await edit.call('nessie_clients_outbox_transition', {
    action: 'unschedule', itemId, expectedRevision: scheduled.payload.revision,
  })
  assert.equal(unscheduled.isError, false, JSON.stringify(unscheduled.payload))
  const draft = await edit.call('nessie_clients_outbox_update', {
    itemId, expectedRevision: unscheduled.payload.revision, endpointId: privateSender.id,
  })
  assert.equal(draft.isError, false, JSON.stringify(draft.payload))
  assert.equal(draft.payload.from, personal.externalUserId)
  assert.equal(draft.payload.status, 'to_review')
  assert.deepEqual(draft.payload.message, { ...unscheduled.payload.message, senderEndpointId: privateSender.id })
  const privateReview = { channel: 'email', itemId, expectedRevision: draft.payload.revision }
  for (const input of [privateReview, { ...privateReview, sendAt: reviewed.sendAt }]) {
    assert.equal((await send.call('nessie_clients_outbox_send', input)).payload.code, 'OUTBOX_SENDER_UNAVAILABLE')
  }
  await prisma.commsConnection.update({ where: { id: personal.id }, data: { status: 'disconnected' } })
  const afterDisconnect = await edit.call('nessie_clients_outbox_email_senders_list')
  assert.deepEqual(afterDisconnect.payload.senders, senders.filter(entry => !entry.privateMailbox))
})

// A connected email account's settings, as its page offers them: a program may
// read and rename it, and can never name a password or another mail server. A
// person's own mailbox is the program's only once that person selected it for
// that program, so Clients scopes alone show nothing of it.
databaseTest('a program edits a team email account in place and never reaches private mail unselected', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  t.after(async () => { await fixture.cleanup(); await prisma.$disconnect() })
  const organizationId = fixture.org.id
  const mailbox = (data: { address: string; label: string; ownerUserId?: string; teamId?: string;
    createdByUserId?: string }) => prisma.mailboxConnection.create({ data: { ...data, organizationId,
    username: data.address, imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test',
    smtpPort: 587 } })
  const mine = await mailbox({ address: 'me@example.test', label: 'Work mail', ownerUserId: fixture.me.id })
  const theirs = await mailbox({ address: 'mate@example.test', label: 'Mate', ownerUserId: fixture.mate.id })
  // The team's help address, whose Clients channel this person manages.
  const help = await mailbox({ address: 'help@example.test', label: 'Help', teamId: fixture.teamA.id,
    createdByUserId: fixture.mate.id })
  await prisma.commsEndpoint.update({ where: { id: fixture.emailA.id }, data: { mailboxConnectionId: help.id,
    grants: { create: { userId: fixture.me.id, role: 'manager', grantedByUserId: fixture.mate.id } } } })
  const client = await connect(fixture, ['clients_read', 'clients_write'])
  const reader = await connect(fixture, ['clients_read'])
  t.after(async () => { await client.close(); await reader.close() })

  const listed = await client.call('nessie_clients_mailbox_list')
  assert.deepEqual(listed.payload.connections.map((row: { id: string }) => row.id), [help.id],
    'the team’s mailbox; not a colleague’s own, and not this person’s own while it is unselected')
  const read = await client.call('nessie_clients_mail_account_get', { mode: 'settings', mailboxConnectionId: help.id })
  assert.deepEqual([read.payload.label, read.payload.canChangeServers, read.payload.canChangeUsername],
    ['Help', false, false], 'a channel manager who is not an admin renames it and no more')
  assert.equal('agentIds' in read.payload, false)

  // Private mail is outside Clients scopes: every tool answers as if it were not there.
  const accountId = `mailbox:${mine.id}`
  for (const [tool, args] of [
    ['nessie_clients_mail_account_get', { mode: 'settings', mailboxConnectionId: mine.id }],
    ['nessie_clients_mail_account_update', { mode: 'settings', mailboxConnectionId: mine.id, label: 'Taken' }],
    ['nessie_clients_mail_account_action', { action: 'test', mailboxConnectionId: mine.id }],
    ['nessie_clients_mail_account_get', { mode: 'sync', accountId }],
    ['nessie_clients_mail_account_update', { mode: 'sync', accountId, pollIntervalMinutes: 30 }],
    ['nessie_clients_mail_account_get', { mode: 'actions', accountId }],
    ['nessie_clients_mail_account_get', { mode: 'settings', mailboxConnectionId: theirs.id }],
  ] as const) {
    assert.equal((await client.call(tool, args)).payload.code, 'ACCOUNT_NOT_FOUND', tool)
  }
  assert.equal((await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: mine.id } })).label, 'Work mail')

  const renamed = await client.call('nessie_clients_mail_account_update', { mode: 'settings', mailboxConnectionId: help.id, label: 'Front desk' })
  assert.equal(renamed.isError, false, JSON.stringify(renamed.payload))
  assert.equal(renamed.payload.label, 'Front desk')
  assert.equal(JSON.stringify(renamed.payload).includes('password'), false)
  assert.equal((await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.emailA.id } })).label, 'Front desk')
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { resourceId: help.id, action: 'mailbox.connection.updated' } })
  assert.deepEqual((audit.metadata as { changed: string[] }).changed, ['label'], 'which field changed, never a value')

  // A password or a mail server is not a field a program has: the call is refused before any service runs.
  for (const forbidden of [{ password: 'guess' }, { imapHost: 'mail.elsewhere.test' }, { smtpHost: 'smtp.elsewhere.test' },
    { address: 'other@example.test' }]) {
    const refused = await client.call('nessie_clients_mail_account_update', { mode: 'settings', mailboxConnectionId: help.id, ...forbidden })
    assert.ok(refused.isError || typeof refused.payload.code === 'string', JSON.stringify(forbidden))
  }
  // Sharing proved this sign-in: its channel manager cannot point it at another account.
  assert.equal((await client.call('nessie_clients_mail_account_update',
    { mode: 'settings', mailboxConnectionId: help.id, username: 'somebody-else' })).payload.code, 'NOT_PERMITTED')
  assert.equal((await client.call('nessie_clients_mail_account_update', { mode: 'settings', mailboxConnectionId: help.id })).payload.code,
    'NOTHING_TO_CHANGE')
  const readOnly = await reader.call('nessie_clients_mail_account_update', { mode: 'settings', mailboxConnectionId: help.id, label: 'Read only' })
  assert.ok(readOnly.isError || typeof readOnly.payload.code === 'string', 'a read-only program changes nothing')
  const stored = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: help.id } })
  assert.deepEqual([stored.label, stored.imapHost, stored.smtpHost, stored.username, stored.address],
    ['Front desk', 'imap.example.test', 'smtp.example.test', 'help@example.test', 'help@example.test'])

  // The account page's own settings: a member reads the team mailbox's check, and only its manager sets it.
  const teamAccount = `mailbox:${help.id}`
  const cadence = await client.call('nessie_clients_mail_account_get', { mode: 'sync', accountId: teamAccount })
  assert.deepEqual([cadence.payload.pollIntervalMinutes, cadence.payload.canManage], [null, false])
  assert.equal((await client.call('nessie_clients_mail_account_update',
    { mode: 'sync', accountId: teamAccount, pollIntervalMinutes: 30 })).payload.code, 'ACCOUNT_NOT_MANAGEABLE')

  // An address a colleague connected for Clients only is its managers' alone, settings included.
  const restricted = await prisma.mailboxConnection.create({ data: { organizationId, address: 'sales@example.test',
    label: 'Sales', username: 'sales@example.test', imapHost: 'imap.example.test', imapPort: 993,
    smtpHost: 'smtp.example.test', smtpPort: 587, teamId: fixture.teamA.id, clientsOnly: true,
    createdByUserId: fixture.mate.id } })
  for (const mode of ['sync', 'actions'] as const) {
    assert.equal((await client.call('nessie_clients_mail_account_get', { mode, accountId: `mailbox:${restricted.id}` })).payload.code,
      'ACCOUNT_NOT_FOUND', mode)
  }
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
      'nessie_clients_message_start', 'nessie_clients_outbox_send',
      'nessie_clients_outreach_send',
      'nessie_clients_phone_call_place',
      'nessie_clients_reply_send', 'nessie_clients_sms_number_prepaid_write',
      'nessie_clients_sms_number_purchase',
      'nessie_clients_sms_payment_action',
      'nessie_newsletter_campaign_send'])
  // Action-scoped tools that require clients_send for their sending/billing actions.
  for (const [name, args] of [
    ['nessie_clients_phone_call_control', { action: 'transfer' }],
    ['nessie_clients_sms_payment_action', { action: 'continue' }],
    ['nessie_clients_telephone_profile_write', { action: 'verification_start' }],
    ['nessie_newsletter_signup_act', { action: 'resend' }],
  ] as const) {
    const found = nessieMcpTools().find((t) => t.name === name)!
    await assert.rejects(found.run({ scopes: held } as unknown as McpToolContext, args), (error) =>
      error instanceof McpScopeError && error.required === 'clients_send', name)
  }
})

test('a program is never Meta’s human agent', () => {
  const runtime = createMcpClientsRuntime(deps(null as never), {
    meta: { client: {}, config: { humanAgentTag: true } } as never,
    sms: null,
    stages: {} as never,
  })
  assert.equal(runtime.send.meta?.humanAgentTag, false)
})
