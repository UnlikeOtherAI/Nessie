import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { McpMailRuntime, GrantedMailbox } from '../src/mcp/mail-runtime.js'
import { projectMailThread } from '../src/mcp/mail-results.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { mailTools } from '../src/mcp/tools/mail.js'

const selected = (id: string, source: GrantedMailbox['source']): GrantedMailbox => ({
  accountId: id, address: id + '@example.test', grantId: 'grant-' + id, label: id, scope: 'personal', source,
})
const accounts = [selected('work', 'gmail'), selected('support', 'mailbox')]
const hit = { id: 'thread', from: 'customer@example.test', subject: 'Revised quote', snippet: 'Monday',
  receivedAt: null, unread: true, hasAttachments: false, messageCount: 1 }
const fixture = (overrides: Partial<McpMailRuntime> = {}): McpToolContext => ({
  scopes: ['mail_read'], adminOrigin: 'https://nessie.example',
  mail: {
    credentialId: 'program', userId: 'person', teamId: 'team', secret: 'fixture', signal: new AbortController().signal,
    grants: async () => accounts, releaseGrants: async () => accounts, allowed: async () => true,
    observe: () => {},
    run: async (_account, work) => work(new AbortController().signal),
    page: async () => ({ items: [hit], nextCursor: 'provider-page-token' }),
    thread: async () => ({ id: 'thread', earlierMessagesMayExist: false, messages: [] }),
    threadUrl: async path => 'https://nessie.example' + path,
    ...overrides,
  } satisfies McpMailRuntime,
} as McpToolContext)

const findTool = (name: string) => mailTools().find(tool => tool.name === name)!
const queries = { query: 'quote', mailboxes: accounts.map(account => ({ mailboxId: account.grantId })) }

test('mail section supports a scoped read via the ordinary MCP runner and isolates provider failures', async () => {
  const context = fixture({ page: async account => {
    if (account.source === 'mailbox') throw new Error('private provider detail')
    return { items: [hit] }
  } })
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context }) })
  const client = new Client({ name: 'mail-demo', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(service)
    await client.connect(caller)
    const section = await client.callTool({ name: 'nessie_tool_section_get', arguments: { section: 'mail' } })
    assert.match(JSON.stringify(section.content), /nessie_mail_accounts_list/)
    const result = await client.callTool({ name: 'nessie_tool_run_read',
      arguments: { name: 'nessie_mail_search', arguments: queries } })
    assert.equal(result.isError, false)
    const json = JSON.stringify(result.content)
    assert.match(json, /Revised quote/)
    assert.match(json, /retry/)
    assert.doesNotMatch(json, /private provider detail/)
    context.scopes = ['clients_read']
    const refused = await client.callTool({ name: 'nessie_mail_accounts_list', arguments: {} })
    assert.equal(refused.isError, true)
  } finally {
    await client.close()
    await server.close()
  }
})

test('changed search or mailbox cannot consume another search continuation', async () => {
  let calls = 0
  const context = fixture({ page: async () => {
    calls++
    return { items: [hit], nextCursor: 'private-next-page' }
  } })
  const tool = findTool('nessie_mail_search')
  const page = await tool.run(context, queries) as { mailboxes: { cursor: string }[] }
  const cursor = page.mailboxes[0]!.cursor
  assert.ok(cursor)
  assert.ok(!cursor.includes('private-next-page'))
  for (const [mailboxId, query] of [['grant-work', 'other'], ['grant-support', 'quote']]) {
    const result = await tool.run(context, { mailboxes: [{ mailboxId, cursor }], query })
    assert.match(JSON.stringify(result), /search_again/)
  }
  assert.equal(calls, 2)
})

test('empty IMAP windows continue within the limit and carry the remaining search', async () => {
  let calls = 0
  const context = fixture({ page: async () => ({ items: [], nextCursor: String(++calls) }) })
  const result = await findTool('nessie_mail_search').run(context, { mailboxes: [{ mailboxId: 'grant-support' }] })
  assert.equal(calls, 4)
  assert.match(JSON.stringify(result), /"complete":false/)
  assert.match(JSON.stringify(result), /"cursor":/)
})

test('a denied budget performs no mailbox work and records only the operation, outcome and duration', async () => {
  const metrics: unknown[] = []
  const context = fixture({ allowed: async () => false, grants: async () => assert.fail('read grants'),
    observe: metric => metrics.push(metric) })
  const result = await findTool('nessie_mail_search').run(context, { ...queries, query: 'private-search-phrase' })
  assert.match(JSON.stringify(result), /MAIL_BUSY/)
  assert.equal(metrics.length, 1)
  assert.deepEqual(Object.keys(metrics[0] as object).sort(), ['durationMs', 'operation', 'outcome'])
  assert.doesNotMatch(JSON.stringify(metrics), /private-search-phrase|example.test/)
})

test('a search that names no mailbox is told what to pass, not that its access failed', async () => {
  const result = await findTool('nessie_mail_search').run(fixture(), { query: 'quote' })
  assert.deepEqual(result, {
    code: 'MCP_TOOL_INPUT_INVALID', error: 'Provide mailboxes or set allInboxes: true.',
  })
})

test('final admission suppresses a revoked source or the entire result', async () => {
  let revoked = false
  const context = fixture({ releaseGrants: async () => revoked ? null : [accounts[1]!] })
  const search = findTool('nessie_mail_search')
  const partial = await search.run(context, queries)
  assert.doesNotMatch(JSON.stringify(partial), /work@example.test/)
  assert.match(JSON.stringify(partial), /support@example.test/)
  revoked = true
  const result = await search.run(context, queries)
  assert.doesNotMatch(JSON.stringify(result), /example.test|Revised quote/)
})

test('a disconnected client finishes its request even when the fresh authority lookup stalls', async () => {
  const controller = new AbortController()
  let finishProof: () => void = () => {}
  const proof = new Promise<GrantedMailbox[]>(resolve => { finishProof = () => resolve(accounts) })
  const context = fixture({ signal: controller.signal, releaseGrants: () => { controller.abort(); return proof } })
  try {
    const result = await findTool('nessie_mail_accounts_list').run(context, {})
    assert.match(JSON.stringify(result), /MAIL_ACCESS_UNAVAILABLE/)
    assert.doesNotMatch(JSON.stringify(result), /example.test/)
  } finally {
    finishProof()
  }
})

test('thread output removes HTML attributes and download paths and marks short bodies and history', () => {
  const message = { id: '1', threadId: 'thread', messageId: null, inReplyTo: null, from: null, to: [], cc: [],
    receivedAt: null, subject: 'Quote', blockedRemoteContent: true, bodyFormat: 'html' as const,
    body: '<p>Quoted text</p><img src="https://tracking.example/">' + '文'.repeat(10_000),
    attachments: [{ filename: 'quote.pdf', contentType: 'application/pdf', sizeBytes: 123,
      downloadPath: '/api/v1/comms/mail/accounts/private-path' }] }
  const output = projectMailThread({ id: 'thread', earlierMessagesMayExist: false, messages: Array(25).fill(message) })
  const body = JSON.stringify(output, null, 2)
  assert.ok(Buffer.byteLength(body) < 80_000)
  assert.ok(output.earlierMessagesMayExist)
  assert.ok(output.messages[0]?.bodyTruncated)
  assert.match(body, /Quoted text/)
  assert.doesNotMatch(body, /tracking.example|private-path/)
})

test('thread lookup uses the selected source and folder, includes a human doorway, and fails closed on revocation', async () => {
  const reader = findTool('nessie_mail_thread_get')
  let reads = 0
  let live = true
  const context = fixture({
    thread: async (grant, input) => {
      reads++
      assert.equal(grant.accountId, 'support')
      assert.deepEqual(input, { threadId: 'thread', folder: 'Work 2026' })
      return { id: 'thread', earlierMessagesMayExist: true, messages: [] }
    },
    releaseGrants: async () => live ? accounts : [],
  })
  const target = { mailboxId: 'grant-support', folder: 'Work 2026' }
  const page = await findTool('nessie_mail_search').run(context, { mailboxes: [target] }) as {
    mailboxes: { matches: { threadId: string }[] }[]
  }
  const args = { ...target, threadId: page.mailboxes[0]!.matches[0]!.threadId }
  for (const other of [{ ...args, folder: 'Other' }, { ...args, threadId: 'thread' },
    { ...args, mailboxId: 'grant-work', folder: undefined }]) {
    assert.match(JSON.stringify(await reader.run(context, other)), /search_again/)
  }
  assert.equal(reads, 0)
  const result = await reader.run(context, args) as { url: string; earlierMessagesMayExist: boolean }
  assert.equal(result.url, 'https://nessie.example/channels/inbox/mail/mailbox/support/threads/thread?folder=Work+2026')
  assert.equal(result.earlierMessagesMayExist, true)
  live = false
  const denied = await reader.run(context, args)
  assert.match(JSON.stringify(denied), /MAIL_ACCESS_UNAVAILABLE/)
  await reader.run(context, { ...args, mailboxId: 'unknown' })
  await reader.run(context, { ...args, mailboxId: 'grant-work' })
  assert.equal(reads, 2)
})

test('nessie_mail_search passes flaggedOnly and hasAttachments independently and together, and binds cursors to both', async () => {
  const seen: Array<{ flaggedOnly?: boolean; hasAttachments?: boolean; filter?: string }> = []
  const context = fixture({
    page: async (_grant, input) => {
      seen.push({
        flaggedOnly: input.flaggedOnly,
        hasAttachments: input.hasAttachments,
        filter: input.filter,
      })
      return { items: [hit], nextCursor: 'provider-next' }
    },
  })
  const search = findTool('nessie_mail_search')
  const target = { mailboxId: 'grant-work' }

  await search.run(context, { mailboxes: [target], flaggedOnly: true })
  await search.run(context, { mailboxes: [target], hasAttachments: true })
  const both = await search.run(context, { mailboxes: [target], flaggedOnly: true, hasAttachments: true }) as {
    mailboxes: Array<{ cursor?: string }>
  }

  assert.deepEqual(seen, [
    { flaggedOnly: true, hasAttachments: undefined, filter: undefined },
    { flaggedOnly: undefined, hasAttachments: true, filter: undefined },
    { flaggedOnly: true, hasAttachments: true, filter: undefined },
  ])

  const cursor = both.mailboxes[0]?.cursor
  assert.ok(cursor)
  const mismatched = await search.run(context, {
    mailboxes: [{ mailboxId: 'grant-work', cursor }],
    flaggedOnly: true,
  })
  assert.match(JSON.stringify(mismatched), /search_again/)
})
