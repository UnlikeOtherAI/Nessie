import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpError } from '@modelcontextprotocol/sdk/types.js'

import { chatgptTools } from '../src/mcp/chatgpt-catalogue.js'
import type { McpConnection } from '../src/mcp/connection-teams.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'

const externalReads = [
  'clients_conversation_list', 'clients_conversation_get', 'clients_contact_list', 'clients_contact_get',
  'clients_contactlists_list', 'clients_contactlist_get', 'clients_crm_record_list', 'clients_crm_record_get',
  'clients_task_search', 'clients_task_list', 'clients_task_get', 'clients_task_people', 'clients_sms_team_numbers',
]
const reads = [
  'dev_work_list', 'dev_session_get', 'dev_machine_work_list',
  'dev_builds_list', 'dev_build_get', 'dev_build_stop_request',
  'team_list', 'project_list', 'board_list', 'board_get', 'task_get', 'task_comment_list',
  'task_attachment_list', 'task_attachment_get', 'space_list', 'doc_list', 'doc_get', 'sheet_describe',
  'sheet_read_range', 'clients_outbox_list', 'clients_outbox_item_get', 'clients_contact_language_policy_get',
  'newsletter_campaign_list', 'newsletter_campaign_get', 'clients_channel_list', 'clients_channel_get',
  'clients_phone_call_list', 'clients_phone_call_history_get',
]
const adds = ['task_create', 'task_attachment_add', 'doc_create', 'clients_note_add', 'clients_contactlist_create',
  'clients_outbox_followup_prepare', 'newsletter_campaign_create']
const externalAdds = ['clients_contactlist_members_add', 'clients_task_create']
const edits = ['doc_update', 'sheet_write_range', 'clients_conversation_update', 'clients_outbox_skip',
  'clients_outbox_restore', 'clients_contact_language_policy_set', 'newsletter_content_set', 'clients_channel_rename']
const externalEdits = ['task_update', 'task_move', 'task_comment_add', 'clients_contactlist_rename', 'clients_contactlist_members_remove']
const names = [...reads, ...externalReads, ...adds, ...externalAdds, ...edits, ...externalEdits]
  .map(name => 'nessie_' + name)
const contactId = '00000000-0000-4000-8000-000000000001'

async function withClient(connection: McpConnection, run: (client: Client) => Promise<void>) {
  const client = new Client({ name: 'chatgpt-catalogue-test', version: '1' })
  const server = buildNessieMcpServer(connection, undefined, undefined, 'chatgpt')
  const [caller, service] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(service)
    await client.connect(caller)
    await run(client)
  } finally {
    await client.close()
    await server.close()
  }
}

test('ChatGPT registers only its fixed, annotated operations, even with every optional section enabled', async () => {
  await withClient({ teams: [], scopes: [], tablesEnabled: true, contextIn() { throw new Error('unexpected admission') } }, async client => {
    const listed = await client.listTools()
    assert.deepEqual(listed.tools.map(tool => tool.name).sort(), [...names].sort())
    assert.doesNotMatch(client.getInstructions()!, /runner|section_get|team_target|checkout/i)
    for (const { name, annotations, inputSchema, description } of listed.tools) {
      const id = name.slice('nessie_'.length)
      assert.deepEqual(annotations, {
        readOnlyHint: [...reads, ...externalReads].includes(id),
        destructiveHint: [...edits, ...externalEdits].includes(id),
        openWorldHint: [...externalReads, ...externalEdits, ...externalAdds].includes(id),
      }, name)
      assert.equal(inputSchema.additionalProperties, false, name)
      for (const reference of JSON.stringify({ inputSchema, description }).match(/nessie_[a-z_]+/g) ?? []) {
        assert.ok(names.includes(reference), reference)
      }
    }
    const excluded = ['nessie_tool_section_list', 'nessie_tool_section_get', 'nessie_team_target',
      'nessie_tool_run_read', 'nessie_tool_run_write', 'nessie_tool_run_delete',
      ...nessieMcpToolSections().flatMap(section => section.tools.map(tool => tool.name))
        .filter(name => !names.includes(name))]
    for (const name of excluded) {
      try {
        const reply = await client.callTool({ name, arguments: {} })
        assert.equal(reply.isError, true, name)
        assert.match(JSON.stringify(reply.content), /not found|unknown tool/i, name)
      } catch (error) {
        assert.ok(error instanceof McpError && /not found|unknown tool/i.test(error.message), name)
      }
    }
  })
})

test('ChatGPT invokes the scoped action, projects its result, and rechecks section access on every call', async () => {
  const updates: unknown[] = []
  let admitted = true
  const context = {
    scopes: ['clients_write'],
    clients: { translation: { setContactPolicy(_actor: unknown, id: string, update: unknown) {
      assert.equal(id, contactId)
      updates.push(update)
      return { ...(update as object), revision: 2, secretServiceData: 'private' }
    } } },
  } as unknown as McpToolContext
  let calls = 0
  await withClient({ teams: [], scopes: context.scopes, async contextIn(_team, section) {
    calls++
    assert.equal(section, 'comms')
    return admitted ? { context } : { error: 'Section access denied.', code: 'SECTION_DENIED' }
  } }, async client => {
    const input = { contactId, languages: ['en'], preferredLanguage: 'en', revision: 1, handling: 'translation_allowed' }
    const update = () => client.callTool({ name: 'nessie_clients_contact_language_policy_set', arguments: input })
    const success = await update()
    assert.equal(success.isError, false, JSON.stringify(success))
    assert.equal(updates.length, 1)
    assert.match(JSON.stringify(success.content), /revision/)
    assert.doesNotMatch(JSON.stringify(success.content), /secretServiceData|private/)
    context.scopes = ['clients_read']
    assert.match(JSON.stringify((await update()).content), /clients_write/)
    admitted = false
    assert.match(JSON.stringify((await update()).content), /SECTION_DENIED/)
    assert.equal(calls, 3)
    assert.equal(updates.length, 1)
  })
})

test('ChatGPT rejects hidden arguments, remote file inputs, formula writes and action dispatch before admission', async () => {
  let calls = 0
  await withClient({ teams: [], scopes: [], async contextIn() { calls++; return { error: 'unexpected', code: 'UNEXPECTED' } } }, async client => {
    for (const [name, args] of [
      ['nessie_dev_build_stop_request', { buildId: 'job_' + '0'.repeat(32), confirmed: true }],
      ['nessie_dev_build_get', { buildId: '../jobs' }],
      ['nessie_task_get', { taskId: contactId, includeWork: true }],
      ['nessie_task_attachment_add', { taskId: contactId, url: 'https://example.org/', filename: 'f', mime: 'text/plain' }],
      ['nessie_sheet_write_range', { pageId: contactId, range: 'A1', rows: [['=1+1']] }],
      ['nessie_newsletter_content_set', { campaignId: contactId, baseRevision: 1, calls: [] }],
      ['nessie_clients_outbox_list', { itemId: contactId, history: true }],
    ] as const) {
      const reply = await client.callTool({ name, arguments: args })
      assert.equal(reply.isError, true, name)
    }
    assert.equal(calls, 0)
  })
})

test('ChatGPT document updates require the current revision of an ordinary editable draft', async () => {
  const page = { id: contactId, kind: 'document', status: 'draft', spaceId: contactId, revision: 4 }
  let core = false
  let writes = 0
  const context = {
    scopes: ['documents_write', 'agents_write'],
    actorContext: { actor: { actorType: 'user', actorId: contactId }, tenant: { organizationId: contactId }, actionContext: {} },
    checkPolicy: async () => ({ allowed: true }),
    knowledge: {
      buildViewer: async () => ({ bypass: true }),
      filterReadablePages: async () => [page],
      provider: {
        getPage: async () => page, getSpace: async () => ({}),
        updatePage: async (_id: string, update: { expectedRevision: number }) => {
          writes++
          assert.equal(update.expectedRevision, 4)
          throw Object.assign(new Error('revision conflict'), { name: 'KnowledgePageRevisionConflictError' })
        },
      },
    },
    prisma: { agentCoreDocument: { findUnique: async () => core ? { agentId: contactId, role: 'instructions' } : null } },
  } as unknown as McpToolContext
  await withClient({ teams: [], scopes: context.scopes, contextIn: async () => ({ context }) }, async client => {
    const update = () => client.callTool({ name: 'nessie_doc_update',
      arguments: { pageId: contactId, expectedRevision: 4, body: 'Project notes' } })
    for (const kind of ['file', 'package', 'spreadsheet']) {
      page.kind = kind
      assert.match(JSON.stringify((await update()).content), /editable document draft/)
    }
    page.kind = 'document'
    page.status = 'published'
    assert.match(JSON.stringify((await update()).content), /editable document draft/)
    page.status = 'draft'
    core = true
    assert.match(JSON.stringify((await update()).content), /editable document draft/)
    assert.equal(writes, 0)
    core = false
    page.revision = 5
    assert.equal((await update()).isError, true)
    assert.equal(writes, 1)
  })
})

test('inbox listing resolves my queue and projects the customer, provider and canonical preview', async () => {
  const sections = nessieMcpToolSections()
  const source = sections.flatMap(section => section.tools).find(tool => tool.name === 'nessie_clients_conversation_list')!
  const row = {
    id: contactId, customer: 'Dara', provider: 'email', assignedTo: 'Mila', state: 'needs_reply',
    latestMessage: { kind: 'inbound', preview: 'Is the studio open on Friday?', occurredAt: '2026-12-09T10:00:00Z' },
  }
  source.run = async (_context, input) => {
    assert.deepEqual(input, { assignee: contactId })
    return { conversations: [{ ...row, automation: { agentId: 'private' } }], nextCursor: 'page2' }
  }
  const { definition } = chatgptTools(sections).find(({ definition }) => definition.name === source.name)!
  const context = { actorContext: { actor: { actorId: contactId } }, scopes: ['clients_read'] } as McpToolContext
  const result = await definition.run(context, { assignee: 'me' })
  assert.deepEqual(result, { conversations: [{ ...row,
    latestMessage: { kind: 'inbound', preview: 'Is the studio open on Friday?' } }], nextCursor: 'page2' })
})
