import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { AgentAccessScope } from '@prisma/client'

import {
  authorizationRedirect,
  isThisResource,
  requestedScopesOf,
  startOAuthAuthorization,
} from '../src/services/mcp-agent/authorization-code.js'
import {
  isAcceptableRedirectUri,
  presentedClientCredentials,
} from '../src/services/mcp-agent/oauth-clients.js'
import { toolAnnotations } from '../src/mcp/server.js'

test('ChatGPT authorizations default to reads and restrict explicit requests to catalog scopes', async () => {
  const asked: string[][] = []
  const prisma = { agentAuthorizationRequest: { create: async ({ data }: { data: { requestedScopes: string[] } }) => {
    asked.push(data.requestedScopes)
    return { id: 'pending' }
  } } }
  const resource = 'https://api.example.test/mcp/chatgpt'
  const start = (query: Record<string, unknown>) => startOAuthAuthorization(prisma as never, {
    client: { id: 'client', clientName: 'Example' } as never,
    query: { code_challenge: 'A'.repeat(43), code_challenge_method: 'S256', response_type: 'code', resource, ...query },
    redirectUri: 'https://example.test/cb', resourceOrigins: ['https://api.example.test'],
  })
  assert.deepEqual(await start({}), { requestId: 'pending' })
  assert.deepEqual(await start({ scope: 'offline_access clients_write clients_send' }), { requestId: 'pending' })
  assert.deepEqual(await start({ scope: 'coding_sessions_read coding_sessions_execute' }), { requestId: 'pending' })
  assert.deepEqual(asked, [['boards_read', 'documents_read', 'clients_read'], ['clients_write'], ['coding_sessions_read']])
  assert.match(JSON.stringify(await start({ scope: 'coding_sessions_execute' })), /invalid_scope/)
  assert.match(JSON.stringify(await start({ scope: 'clients_send' })), /invalid_scope/)
  for (const suffix of ['/', '?x=1', '#x', '/more']) {
    assert.match(JSON.stringify(await start({ resource: resource + suffix })), /invalid_target/)
  }
})

// The rules that decide where an authorization code may go and what a client
// may ask for. Each is small; getting any one wrong hands a code, or a scope,
// to somebody who should not have it.

test('a code goes only to https, or to http on this machine', () => {
  // ChatGPT, Claude and Claude Code, as they register.
  assert.ok(isAcceptableRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect'))
  assert.ok(isAcceptableRedirectUri('https://claude.ai/api/mcp/auth_callback'))
  assert.ok(isAcceptableRedirectUri('http://localhost:33418/callback'))
  assert.ok(isAcceptableRedirectUri('http://127.0.0.1:8080/callback'))
  assert.ok(isAcceptableRedirectUri('http://[::1]:8080/callback'))

  // Plain http to anywhere else is readable on the wire; a custom scheme can be
  // claimed by any app on the device; a fragment or embedded credentials are
  // not a redirect target at all.
  assert.ok(!isAcceptableRedirectUri('http://evil.example/callback'))
  assert.ok(!isAcceptableRedirectUri('cursor://anysphere.cursor/oauth/callback'))
  assert.ok(!isAcceptableRedirectUri('javascript:alert(1)'))
  assert.ok(!isAcceptableRedirectUri('https://chatgpt.com/cb#frag'))
  assert.ok(!isAcceptableRedirectUri('https://user:pass@chatgpt.com/cb'))
  assert.ok(!isAcceptableRedirectUri('not a url'))
})

test('a scope request names Nessie scopes, and foreign names are ignored, not fatal', () => {
  const defaults = Object.keys(AgentAccessScope).filter(scope =>
    scope !== 'coding_sessions_read' && scope !== 'coding_sessions_execute'
    && scope !== 'finance_read' && scope !== 'finance_write')
  assert.deepEqual(requestedScopesOf('boards_read documents_write'), ['boards_read', 'documents_write'])
  // Clients add these on their own; refusing them would refuse the client.
  assert.deepEqual(requestedScopesOf('openid offline_access boards_read'), ['boards_read'])
  // Older clients keep their existing request; coding access is never implicit.
  assert.deepEqual(requestedScopesOf(undefined), defaults)
  assert.deepEqual(requestedScopesOf('openid'), defaults)
  // The retired scope is not resurrected by asking for it.
  assert.ok(!requestedScopesOf('documents_publish').includes('documents_publish' as never))
})

test('coding read and execution scopes must each be named explicitly', () => {
  assert.deepEqual(requestedScopesOf('coding_sessions_read'), ['coding_sessions_read'])
  assert.deepEqual(requestedScopesOf('coding_sessions_execute'), ['coding_sessions_execute'])
  assert.deepEqual(requestedScopesOf('openid coding_sessions_execute unknown'), ['coding_sessions_execute'])
  assert.deepEqual(requestedScopesOf('coding_sessions_execute coding_sessions_read coding_sessions_read'),
    ['coding_sessions_read', 'coding_sessions_execute'])
  assert.deepEqual(requestedScopesOf('coding_sessions'), requestedScopesOf(undefined))
})

test('a resource indicator must name this MCP server', () => {
  const issuer = ['https://api.nessie.works']
  assert.ok(isThisResource('https://api.nessie.works/mcp', issuer))
  assert.ok(isThisResource('https://api.nessie.works/mcp/', issuer))
  assert.ok(isThisResource('https://API.nessie.works/mcp', issuer))
  assert.ok(isThisResource('https://api.nessie.works', issuer))
  assert.ok(!isThisResource('https://api.nessie.works/api', issuer))
  assert.ok(!isThisResource('https://other.example/mcp', issuer))
  assert.ok(!isThisResource('https://api.nessie.works/mcp?x=1', issuer))
  assert.ok(!isThisResource('nonsense', issuer))
})

test('a resource may name the server at an alias origin that proxies it', () => {
  const origins = ['https://api.nessie.works', 'https://nessie.works']
  assert.ok(isThisResource('https://nessie.works/mcp', origins))
  assert.ok(isThisResource('https://api.nessie.works/mcp', origins))
  assert.ok(!isThisResource('https://nessie.works/api', origins))
  assert.ok(!isThisResource('https://www.nessie.works/mcp', origins), 'only the listed origins')
})

test('every authorization response carries iss and the client state, success or not', () => {
  const issued = new URL(authorizationRedirect(
    { issuer: 'https://api.nessie.works', redirectUri: 'https://chatgpt.com/cb?keep=1', state: 's-1' },
    { code: 'abc' },
  ))
  assert.equal(issued.searchParams.get('code'), 'abc')
  assert.equal(issued.searchParams.get('state'), 's-1')
  assert.equal(issued.searchParams.get('iss'), 'https://api.nessie.works')
  assert.equal(issued.searchParams.get('keep'), '1', 'a registered query string survives')

  const refused = new URL(authorizationRedirect(
    { issuer: 'https://api.nessie.works', redirectUri: 'http://localhost:3000/callback', state: null },
    { error: 'access_denied' },
  ))
  assert.equal(refused.searchParams.get('error'), 'access_denied')
  assert.equal(refused.searchParams.get('code'), null)
  assert.equal(refused.searchParams.get('state'), null)
  assert.equal(refused.searchParams.get('iss'), 'https://api.nessie.works')
})

test('client credentials are read from Basic or from the body', () => {
  const basic = Buffer.from('client%201:s%3Acret').toString('base64')
  assert.deepEqual(
    presentedClientCredentials(`Basic ${basic}`, { client_id: 'ignored' }),
    { clientId: 'client 1', clientSecret: 's:cret' },
  )
  assert.deepEqual(
    presentedClientCredentials(undefined, { client_id: 'c', client_secret: 'x' }),
    { clientId: 'c', clientSecret: 'x' },
  )
  assert.deepEqual(
    presentedClientCredentials(undefined, { client_id: 'public' }),
    { clientId: 'public', clientSecret: null },
  )
})

test('a tool declares what it does, and reads are never presented as writes', () => {
  // ChatGPT asks before any tool without readOnlyHint; Claude shows the same
  // hints. A read that says nothing is treated as a write.
  assert.deepEqual(toolAnnotations('read'), { readOnlyHint: true })
  assert.deepEqual(toolAnnotations('write'), { destructiveHint: false, readOnlyHint: false })
  assert.deepEqual(toolAnnotations('delete'), { destructiveHint: true, readOnlyHint: false })
})

test('every MCP tool that only looks is declared a read', async () => {
  const { nessieMcpTools } = await import('../src/mcp/server.js')
  // These established operation names are read-only without a read suffix.
  // Profile review only returns a proposal; outreach batch review changes state.
  // A table query only reads: it runs in a read-only transaction.
  // Outbox summary counts drafts. The media check reports eligibility without sharing documents.
  // Contact counts and signup form properties only read what the People list and form editor show.
  // Document search and the version list read what the Documents search box and page history show.
  const readNamesWithoutReadSuffix = new Set([
    'nessie_clients_task_search', 'nessie_clients_task_people', 'nessie_clients_crm_profile_review',
    'nessie_clients_contact_counts', 'nessie_newsletter_signup_form_properties', 'nessie_clients_conversation_proposal_review',
    'nessie_clients_outbox_summary', 'nessie_clients_email_media_check',
    'nessie_clients_website_chat_folder_candidates',
    'nessie_clients_sms_status', 'nessie_clients_sms_directory', 'nessie_clients_sms_team_numbers',
    'nessie_clients_sms_countries', 'nessie_clients_sms_eligibility', 'nessie_clients_sms_register_lookup',
    'nessie_clients_sms_inventory', 'nessie_clients_sms_payment_status',
    'nessie_finance_overview', 'nessie_finance_client_search', 'nessie_finance_issuer_reconcile',
    'nessie_finance_association_review', 'nessie_finance_credit_review', 'nessie_finance_invoice_review',
    'nessie_finance_document_mail_review', 'nessie_finance_settlement_review', 'nessie_finance_statement_review',
    'nessie_finance_conversion_preview', 'nessie_finance_report_download', 'nessie_finance_ledger_statement_download',
    'nessie_table_query', 'nessie_mail_search', 'nessie_channels_inbox_unread', 'nessie_channels_search',
    'nessie_task_search', 'nessie_doc_search', 'nessie_doc_versions',
  ])
  for (const tool of nessieMcpTools()) {
    if (tool.name === 'nessie_finance_report_export' || tool.name === 'nessie_channels_mark_read') {
      // Freezing an export creates a saved report version; marking Channels Inbox items read updates read cursors.
      assert.equal(tool.effect, 'write')
      continue
    }
    const looksOnly = /_(list|get|read|read_range|export|describe|find|inspect)$/.test(tool.name)
      || readNamesWithoutReadSuffix.has(tool.name)
    assert.equal(tool.effect === 'read', looksOnly, `${tool.name} is declared ${tool.effect}`)
  }
})

test('every MCP tool has a title a person can read', async () => {
  // Claude's connector directory requires a title on every tool, and clients
  // show it in tool lists and approval prompts instead of the snake_case name.
  const { nessieMcpTools } = await import('../src/mcp/server.js')
  const titles = new Set<string>()
  for (const tool of nessieMcpTools()) {
    assert.match(tool.title, /^[A-Z][^_]{2,59}$/, `${tool.name} has the title "${tool.title}"`)
    assert.ok(!titles.has(tool.title), `"${tool.title}" names two tools`)
    titles.add(tool.title)
  }
})

test('the listed tools, the skill reader among them, have short unique titles', async () => {
  // The eight tools every client shows. nessie_skill_get is a doorway only if a client lists it.
  const { buildNessieMcpServer, nessieMcpTools } = await import('../src/mcp/server.js')
  const server = buildNessieMcpServer({ teams: [], scopes: [],
    contextIn: async () => { throw new Error('listing tools enters no team') } })
  const client = new Client({ name: 'listed-titles', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service)
  await client.connect(caller)
  try {
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map(tool => tool.name), [
      'nessie_team_target', 'nessie_team_list', 'nessie_tool_section_list', 'nessie_tool_section_get',
      'nessie_skill_get', 'nessie_tool_run_read', 'nessie_tool_run_write', 'nessie_tool_run_delete',
    ])
    const titles = [...tools.map(tool => tool.title ?? ''), ...nessieMcpTools().map(tool => tool.title)]
    for (const title of titles) assert.match(title, /^[A-Z][^_]{2,59}$/)
    assert.equal(new Set(titles).size, titles.length, 'no two tools share a title')
    assert.equal(tools.find(tool => tool.name === 'nessie_skill_get')?.annotations?.readOnlyHint, true)
  } finally {
    await client.close()
    await server.close()
  }
})
