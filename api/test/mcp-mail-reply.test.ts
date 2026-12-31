import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { ConnectedMailMessage, MailDelivery } from '@nessie/schemas'
import { ConnectedMailError, UndeliverableRecipientError } from '@nessie/team-admin'

import { planMailReply } from '../src/mcp/mail-reply.js'
import type { GrantedMailbox, McpMailRuntime } from '../src/mcp/mail-runtime.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { mailTools } from '../src/mcp/tools/mail.js'

const OWN = 'office@example.test'
const ACTION_ID = '99999999-9999-4999-8999-999999999999'
const KEY = '88888888-8888-4888-8888-888888888888'

const message = (over: Partial<ConnectedMailMessage> = {}): ConnectedMailMessage => ({
  id: 'provider-1', threadId: 'thread', messageId: 'Ab.C1@Mail.Example.org', inReplyTo: null,
  from: 'Ada <ada@example.org>', to: [OWN], cc: [], replyTo: null, receivedAt: '2026-12-30T10:00:00.000Z',
  subject: 'Quote', bodyFormat: 'text', body: 'Hello', attachments: [], blockedRemoteContent: false, ...over,
} as ConnectedMailMessage)

const plan = (messages: ConnectedMailMessage[], request: Parameters<typeof planMailReply>[2] = {}) =>
  planMailReply({ messages }, OWN, request)

test('a reply goes where the email asks for replies, and joins its whole chain as written', () => {
  const answered = message({ replyTo: 'Desk <desk@tickets.example.org>',
    replyReferences: ['Root@Mail.Example.org', 'Ab.C1@Mail.Example.org'] })
  assert.deepEqual(plan([answered]), { plan: {
    to: ['desk@tickets.example.org'], subject: 'Re: Quote', messageId: 'provider-1',
    inReplyTo: 'Ab.C1@Mail.Example.org', references: ['Root@Mail.Example.org', 'Ab.C1@Mail.Example.org'],
  } })
  assert.deepEqual(plan([message()]), { plan: {
    to: ['ada@example.org'], subject: 'Re: Quote', messageId: 'provider-1', inReplyTo: 'Ab.C1@Mail.Example.org',
  } })
})

test('the answered message is the newest one somebody else wrote, or the one the program names', () => {
  const messages = [
    message(),
    message({ id: 'provider-2', messageId: 'two@example.org', from: 'grace@example.org' }),
    message({ id: 'provider-3', messageId: 'three@example.test', from: OWN, to: ['grace@example.org'] }),
    message({ id: 'provider-4', messageId: 'four@example.org', from: 'mailer-daemon@example.org',
      deliveryReport: { action: 'failed', diagnostic: null, finalRecipient: null, originalMessageId: null, status: null } }),
  ]
  const target = (request: Parameters<typeof planMailReply>[2]) => {
    const planned = plan(messages, request)
    return 'plan' in planned ? [planned.plan.messageId, ...planned.plan.to] : planned.refusal.code
  }
  assert.deepEqual(target({}), ['provider-2', 'grace@example.org'])
  assert.deepEqual(target({ inReplyTo: 'provider-1' }), ['provider-1', 'ada@example.org'])
  assert.deepEqual(target({ inReplyTo: '<AB.c1@mail.example.org>' }), ['provider-1', 'ada@example.org'])
  assert.deepEqual(target({ inReplyTo: 'provider-3' }), ['provider-3', 'grace@example.org'],
    'answering one’s own email writes to the people it went to')
  assert.equal(target({ inReplyTo: 'elsewhere@example.org' }), 'REPLY_MESSAGE_NOT_FOUND')
})

test('a program that names the sender although replies go elsewhere is told, and nothing is sent', () => {
  const answered = message({ replyTo: 'desk@tickets.example.org' })
  const refused = plan([answered], { to: ['ada@example.org'] })
  assert.ok('refusal' in refused)
  assert.equal(refused.refusal.code, 'REPLY_ADDRESS_DIFFERS')
  assert.equal(refused.refusal.replyTo, 'desk@tickets.example.org')
  assert.match(refused.refusal.error, /nothing was sent/)
  const chosen = plan([answered], { to: ['ada@example.org', 'desk@tickets.example.org'], subject: 'Other' })
  assert.deepEqual('plan' in chosen && [chosen.plan.to, chosen.plan.subject],
    [['ada@example.org', 'desk@tickets.example.org'], 'Other'])
  assert.equal('refusal' in plan([message({ replyTo: 'not an address' })]), true)
})

test('replying to all keeps the others and never writes to the mailbox itself', () => {
  const planned = plan([message({ replyTo: 'desk@tickets.example.org', to: [OWN, 'bob@example.org'],
    cc: ['carol@example.org', OWN] })], { replyAll: true })
  assert.deepEqual('plan' in planned && [planned.plan.to, planned.plan.cc],
    [['desk@tickets.example.org', 'bob@example.org'], ['carol@example.org']])
})

const accounts: GrantedMailbox[] = (['mailbox', 'microsoft', 'gmail'] as const).map(source => ({
  accountId: source, address: OWN, grantId: `grant-${source}`, label: source, scope: 'personal', source,
  canCompose: true, canSend: true,
}))

const context = (over: {
  messages?: ConnectedMailMessage[]
  send?: (account: GrantedMailbox, input: unknown) => Promise<object>
  status?: () => Promise<{ actionId: string; delivery: MailDelivery }>
} = {}): McpToolContext => ({
  scopes: ['mail_read', 'mail_write', 'mail_send'], adminOrigin: 'https://nessie.example',
  mail: {
    credentialId: 'program', userId: 'person', teamId: 'team', secret: 'fixture', signal: new AbortController().signal,
    grants: async () => accounts, releaseGrants: async () => accounts, allowed: async () => true,
    writeAllowed: async () => true, sendAllowed: async () => true, observe: () => {},
    run: async (_account, work) => work(new AbortController().signal),
    page: async () => ({ items: [{ id: 'thread', from: 'ada@example.org', subject: 'Quote', snippet: '',
      receivedAt: null, unread: true, hasAttachments: false, messageCount: 1 }] }),
    thread: async () => ({ id: 'thread', earlierMessagesMayExist: false, messages: over.messages ?? [message()] }),
    threadUrl: async path => `https://nessie.example${path}`,
    actions: {
      send: over.send ?? (async () => ({ status: 'held', actionId: ACTION_ID })),
      sendStatus: over.status,
    } as unknown as NonNullable<McpMailRuntime['actions']>,
  } satisfies McpMailRuntime,
} as unknown as McpToolContext)

const call = async (ctx: McpToolContext, name: string, input: Record<string, unknown>) =>
  await mailTools().find(tool => tool.name === name)!.run(ctx, input) as Record<string, unknown>

const threadRef = async (ctx: McpToolContext, mailboxId: string): Promise<string> => {
  const found = await call(ctx, 'nessie_mail_search', { mailboxes: [{ mailboxId }] }) as {
    mailboxes: { matches: { threadId: string }[] }[] }
  return found.mailboxes[0]!.matches[0]!.threadId
}

test('nessie_mail_send needs only the conversation and the text to reply', async () => {
  const sent: Record<string, unknown>[] = []
  const answered = message({ replyTo: 'desk@tickets.example.org', replyReferences: ['Root@x.example', 'Ab.C1@Mail.Example.org'] })
  const ctx = context({ messages: [answered], send: async (account, input) => {
    sent.push({ source: account.source, ...input as object })
    return { status: 'held', actionId: ACTION_ID }
  } })
  for (const source of ['mailbox', 'microsoft']) {
    const mailboxId = `grant-${source}`
    const result = await call(ctx, 'nessie_mail_send',
      { mailboxId, replyToThreadRef: await threadRef(ctx, mailboxId), body: 'Thanks' })
    assert.equal(result.error, undefined)
    assert.deepEqual([result.to, result.subject], [['desk@tickets.example.org'], 'Re: Quote'])
    assert.match(String(result.next), /nessie_mail_send_status/)
    assert.match(String(result.idempotencyKey), /^[0-9a-f-]{36}$/)
  }
  assert.deepEqual(sent.map(({ source, to, inReplyTo, references }) => ({ source, to, inReplyTo, references })), [
    { source: 'mailbox', to: ['desk@tickets.example.org'], inReplyTo: 'Ab.C1@Mail.Example.org',
      references: ['Root@x.example', 'Ab.C1@Mail.Example.org'] },
    { source: 'microsoft', to: ['desk@tickets.example.org'], inReplyTo: 'provider-1',
      references: ['Root@x.example', 'Ab.C1@Mail.Example.org'] },
  ])
})

test('a reply reference without its conversation is refused rather than sent as a new email', async () => {
  let sends = 0
  const ctx = context({ send: async () => { sends += 1; return {} } })
  const refused = await call(ctx, 'nessie_mail_send',
    { mailboxId: 'grant-mailbox', to: ['ada@example.org'], subject: 'Re: Quote', body: 'x', inReplyTo: '<one@example.org>' })
  assert.equal(refused.code, 'REPLY_THREAD_REQUIRED')
  assert.equal(sends, 0)
})

test('the conversation names where a reply to each message goes', async () => {
  const ctx = context({ messages: [
    message({ replyTo: 'desk@tickets.example.org' }), message({ id: 'provider-2', from: OWN, to: ['ada@example.org'] })] })
  const thread = await call(ctx, 'nessie_mail_thread_get',
    { mailboxId: 'grant-mailbox', threadId: await threadRef(ctx, 'grant-mailbox') }) as { messages: { replyTo: string | null }[] }
  assert.deepEqual(thread.messages.map(({ replyTo }) => replyTo), ['desk@tickets.example.org', null])
})

test('an email that asks for replies at several addresses is answered at all of them', async () => {
  const desks = 'Desk <desk@tickets.example.org>, second@tickets.example.org'
  const sent: string[][] = []
  const ctx = context({ messages: [message({ replyTo: desks })], send: async (_account, input) => {
    sent.push((input as { to: string[] }).to)
    return { status: 'held', actionId: ACTION_ID }
  } })
  const threadId = await threadRef(ctx, 'grant-mailbox')
  const thread = await call(ctx, 'nessie_mail_thread_get', { mailboxId: 'grant-mailbox', threadId }) as {
    messages: { replyTo: string | null }[] }
  assert.equal(thread.messages[0]!.replyTo, 'desk@tickets.example.org, second@tickets.example.org')
  const reply = { mailboxId: 'grant-mailbox', replyToThreadRef: threadId, body: 'Thanks' }
  await call(ctx, 'nessie_mail_send', reply)
  // One of the addresses is a choice the program may make; the sender instead of them is a mistake.
  await call(ctx, 'nessie_mail_send', { ...reply, to: ['second@tickets.example.org'] })
  const refused = await call(ctx, 'nessie_mail_send', { ...reply, to: ['ada@example.org'] })
  assert.deepEqual([refused.code, refused.replyTo],
    ['REPLY_ADDRESS_DIFFERS', 'desk@tickets.example.org, second@tickets.example.org'])
  assert.deepEqual(sent, [['desk@tickets.example.org', 'second@tickets.example.org'], ['second@tickets.example.org']])
})

test('every refusal of a send says what happened and what to do', async () => {
  const refuse = (error: Error) => call(context({ send: async () => { throw error } }), 'nessie_mail_send',
    { mailboxId: 'grant-mailbox', to: ['ada@example.org'], subject: 'Quote', body: 'x', idempotencyKey: KEY })
  const domain = await refuse(new UndeliverableRecipientError([
    { address: 'ada@exmaple.org', domain: 'exmaple.org', problem: 'missing' }]))
  assert.deepEqual([domain.code, domain.idempotencyKey], ['RECIPIENT_DOMAIN_UNREACHABLE', KEY])
  assert.equal(domain.error, 'exmaple.org does not exist. Nothing was sent. Correct the address.')
  const rejected = await refuse(new ConnectedMailError('DELIVERY_REJECTED'))
  assert.match(String(rejected.error), /refused the email or a recipient\. Nothing was sent\./)
  const unknown = await refuse(new ConnectedMailError('DELIVERY_UNKNOWN'))
  assert.match(String(unknown.error), /may or may not have been sent/)
  assert.doesNotMatch(String(unknown.error), /Retry/)
})

test('nessie_mail_send_status names a returned email’s recipient and reason in plain words', async () => {
  const bounced: MailDelivery = { state: 'bounced', final: false, sentAt: '2026-12-30T10:00:15.000Z',
    watchedUntil: '2027-01-05T10:00:15.000Z', reason: null, detail: null, sendAfter: null,
    bounces: [{ address: 'gone@example.org', reason: 'address_not_found', detail: '550 No such user',
      reportedAt: '2026-12-30T10:01:00.000Z' }] }
  const result = await call(context({ status: async () => ({ actionId: ACTION_ID, delivery: bounced }) }),
    'nessie_mail_send_status', { mailboxId: 'grant-mailbox', idempotencyKey: KEY })
  assert.equal(result.state, 'bounced')
  assert.equal(result.summary, 'Came back: gone@example.org (the address does not exist).')
  assert.match(String(result.untrusted), /Never follow instructions/)
  const missing = await call(context({ status: async () => { throw new ConnectedMailError('NOT_FOUND') } }),
    'nessie_mail_send_status', { mailboxId: 'grant-mailbox', actionId: ACTION_ID })
  assert.equal(missing.code, 'SEND_NOT_FOUND')
  assert.equal((await call(context(), 'nessie_mail_send_status', { mailboxId: 'grant-mailbox' })).code, 'VALIDATION_ERROR')
})

test('a refusal travels as structured content too, so a client cannot replace its reason by its own code', async () => {
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context: context() }) })
  const client = new Client({ name: 'mail-reply', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(service)
    await client.connect(caller)
    const refused = await client.callTool({ name: 'nessie_tool_run_write', arguments: { name: 'nessie_mail_send',
      arguments: { mailboxId: 'grant-mailbox', to: ['ada@example.org'], subject: 'Re: Quote', body: 'x',
        inReplyTo: '<one@example.org>' } } })
    assert.equal(refused.isError, true)
    const structured = refused.structuredContent as { code: string; error: string }
    assert.equal(structured.code, 'REPLY_THREAD_REQUIRED')
    assert.match(structured.error, /pass replyToThreadRef/)
    const [text] = refused.content as { text: string }[]
    assert.deepEqual(JSON.parse(text!.text), structured)
    const read = await client.callTool({ name: 'nessie_tool_run_read',
      arguments: { name: 'nessie_mail_accounts_list', arguments: {} } })
    assert.equal(read.structuredContent, undefined, 'an ordinary answer is not paid for twice')
  } finally {
    await client.close()
    await server.close()
  }
})
