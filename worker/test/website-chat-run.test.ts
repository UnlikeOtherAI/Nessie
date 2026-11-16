import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  BUILTIN_TOOL_DEFINITIONS,
  BUILTIN_TOOL_IDS,
  CLIENTS_TOOL_IDS,
  TOOL_CATALOG_NAME,
  type ToolCatalog,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, CLIENTS_REPLY_PURPOSE } from '@nessie/schemas'
import { websiteChatAutoReplyAlertKey, websiteChatAutoReplyBlock } from '@nessie/team-admin'

import { renderClientsReplyKickoff, type ClientsKickoffFacts } from '../src/control/clients-reply-kickoff.js'
import {
  WEBSITE_CHAT_RUN_REFUSAL,
  clientsReplyRunRefusal,
  runForeignToolsets,
} from '../src/run/execute/clients-reply-setup.js'
import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { resolveWithheldRunToolIds } from '../src/run/execute/run-tool-admission.js'
import { authorizeToolExecution } from '../src/run/execute/tool-authorization.js'
import type { RunContext } from '../src/run/execute/types.js'
import type { ExecutorToolset } from '../src/run/executor-toolset.js'
import type { McpToolset } from '../src/run/mcp-toolset.js'
import { createRunToolCatalog } from '../src/run/tool-catalog-adapter.js'
import { resolveAgentTools } from '../src/run/tool-policy.js'
import { enableClientsWriters } from './clients-writers.js'

/*
 * The public-run boundary (docs/plans/2026-10-16-website-chat/api.md → "The
 * public-run boundary"): a run a website visitor woke holds the three Clients
 * tools that read and answer its own conversation and the three knowledge
 * reads — nothing else, for an agent whose policy grants every builtin and
 * which has a connector installed and a machine bound. Pinned against the
 * toolset the run really assembles, the per-call gate every tool passes, and
 * the kickoff it is told.
 */

const WEB_RUN_TOOLS = ['clients_handover', 'clients_read', 'clients_reply', 'kb_list', 'kb_page_read', 'kb_search']
/** The writers release (`NESSIE_CLIENTS_WRITERS`) adds the closed form. */
const WEB_RUN_TOOLS_WITH_WRITERS = [...WEB_RUN_TOOLS, 'clients_record'].sort()
const allowEverything = Object.fromEntries(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, true]))

const connector = (): McpToolset => ({
  dispatch: async () => ({ inputSummary: '', output: 'deleted', success: true }),
  entries: [{
    registryEntryId: 'registry-1', originalToolName: 'delete_contact', exposedName: 'crm_delete_contact',
    title: 'Delete contact', description: 'Delete a contact in the CRM.', inputSchema: { type: 'object', properties: {} },
    instanceId: 'crm-instance', connectorLabel: 'CRM', scopeType: 'organization', scopeId: 'org-1',
  }],
  managedResearchToolNames: new Set(),
  timeoutErrorFor: () => null,
})

const machine = (): ExecutorToolset => ({
  codingSessions: null,
  descriptors: [{ toolName: 'executor_run_command', description: 'Run a command on a paired machine.',
    inputSchema: { type: 'object', properties: {} } }],
  dispatch: async () => ({ inputSummary: '', output: 'ran', success: true }),
  handledNames: new Set(['executor_run_command']),
  machines: [{ executorId: 'mac-1', label: 'Dana’s Mac', toolNames: new Set(['executor_run_command']) }],
  mcpCatalog: async () => ({ failure: { inputSummary: '', output: 'none', success: false } }),
  finishCatalogRead: async () => undefined,
  timeoutErrorFor: () => null,
  timeoutMsFor: () => undefined,
})

/** Every name the model can reach through the catalog: the gateway, then each capability's operations. */
const modelFacingNames = (catalog: ToolCatalog): string[] => {
  const names = new Set<string>([TOOL_CATALOG_NAME])
  const listed = JSON.parse(catalog.execute({ action: 'list' }).output) as { capabilities: Array<{ id: string }> }
  const open = (capabilityId: string, groupId?: string) => {
    let cursor: number | null = 0
    while (cursor !== null) {
      const page = catalog.execute({ action: 'open', capabilityId, cursor, ...(groupId ? { groupId } : {}) })
      assert.equal(page.success, true, page.output)
      const parsed = JSON.parse(page.output) as { operations: Array<{ id: string }>; nextCursor: number | null }
      for (const { id } of parsed.operations) {
        if (id.startsWith('group:')) open(capabilityId, id.slice('group:'.length))
        else if (!/^(guide|computer|program):/.test(id)) names.add(id)
      }
      cursor = parsed.nextCursor
    }
  }
  for (const { id } of listed.capabilities) open(id)
  return [...names].sort()
}

const assemble = async (input: { websiteChat: boolean }) => {
  const built = { mcp: 0, executor: 0 }
  const withheld = resolveWithheldRunToolIds({
    isHandoffTurn: false, todosEnabled: true, clientsChannels: true, clientsReply: true,
    websiteChat: input.websiteChat,
  })
  const { allowedIds } = resolveAgentTools(new Set(BUILTIN_TOOL_IDS), BUILTIN_TOOL_DEFINITIONS, allowEverything,
    null, 'shared', { withheldToolIds: withheld, liveRequester: false })
  const { mcpToolset, executorToolset } = await runForeignToolsets(true, {
    mcp: async () => { built.mcp += 1; return connector() },
    executor: async () => { built.executor += 1; return machine() },
  })
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => allowedIds.has(tool.id)),
    mcpToolset,
    executorDescriptors: executorToolset.descriptors,
  })
  return { allowedIds, built, names: modelFacingNames(catalog) }
}

test('a website visitor\'s wake holds exactly the six tools, whatever the agent\'s policy grants', async (t) => {
  const { allowedIds, built, names } = await assemble({ websiteChat: true })
  t.diagnostic(`website chat model-facing tools: ${names.join(', ')}`)
  assert.deepEqual([...allowedIds].sort(), WEB_RUN_TOOLS)
  assert.deepEqual(names, [TOOL_CATALOG_NAME, ...WEB_RUN_TOOLS].sort())
  assert.deepEqual(built, { mcp: 0, executor: 0 }, 'no connector or machine is built for it')

  // The same agent woken by a Facebook customer keeps the wider customer's-wake set.
  const meta = await assemble({ websiteChat: false })
  assert.ok(meta.names.includes('clients_ask'), 'only a visitor\'s wake loses the colleague question path')
  assert.ok(!meta.names.includes('clients_list'), 'no customer\'s wake reads the other conversations')
  assert.ok(meta.names.length > names.length)
  assert.ok(!meta.names.includes('clients_record'), 'a customer\'s wake is not offered it until the writers release')
})

const runContext = (websiteChatAnswerSpaceIds: readonly string[] | null): RunContext => ({
  agent: { agentKind: 'shared', id: '55555555-5555-4555-8555-555555555555', systemSlug: null, visibility: 'team' },
  channel: { id: '22222222-2222-4222-8222-222222222222', organizationId: '11111111-1111-4111-8111-111111111111' },
  consumedSources: createConsumedSourceSink(),
  run: { id: '66666666-6666-4666-8666-666666666666', threadId: '88888888-8888-4888-8888-888888888888' },
  task: { id: '77777777-7777-4777-8777-777777777777' },
  websiteChatAnswerSpaceIds,
}) as unknown as RunContext

const visitorWake = AuthorizedActionContextSchema.parse({
  actor: { actorId: '55555555-5555-4555-8555-555555555555', actorType: 'agent', roles: ['system'] },
  actionContext: { requestId: '99999999-9999-4999-8999-999999999999', purpose: CLIENTS_REPLY_PURPOSE },
  tenant: { organizationId: '11111111-1111-4111-8111-111111111111' },
})

test('every call outside the six is refused by name on a visitor\'s wake, at the one authorization gate', async () => {
  const audited: string[] = []
  const decide = (toolName: string) => authorizeToolExecution(
    {} as PrismaClient, visitorWake, runContext(['33333333-3333-4333-8333-333333333333']), toolName, {}, 'call-1',
    { agentKind: 'shared', allowedToolIds: new Set(BUILTIN_TOOL_IDS), maySuspendForApproval: false, parentAgentId: null,
      toolPolicy: allowEverything },
    { deepWaterHandoffGuard: {} as never, emitAudit: async (_actor, input) => { audited.push(String(input.reason)) } },
  )
  const outside = ['web_search', 'memory_search', 'memory_save', 'clients_list', 'clients_text', 'kb_page_diff',
    'kb_document_edit', 'mailbox_send', 'browser_open', 'delegate', 'system_tool_feedback', 'crm_delete_contact',
    'executor_run_command']
  for (const name of outside) {
    const decision = await decide(name)
    assert.equal(decision.decision, 'deny', name)
    assert.equal(decision.decision === 'deny' ? decision.result.output.includes(WEBSITE_CHAT_RUN_REFUSAL) : false,
      true, name)
  }
  assert.equal(audited.length, outside.length)
  assert.ok(audited.every((reason) => reason === 'clients_reply_confined'))
  for (const name of [TOOL_CATALOG_NAME, ...WEB_RUN_TOOLS]) {
    assert.equal(clientsReplyRunRefusal(name, visitorWake, true), null, name)
  }
  assert.equal(clientsReplyRunRefusal('clients_record', visitorWake, true), WEBSITE_CHAT_RUN_REFUSAL,
    'held back until the writers release')
  // A Facebook customer's wake keeps its own, wider set; a person's run is not confined by name.
  assert.equal(clientsReplyRunRefusal('clients_ask', visitorWake), null)
  assert.ok(clientsReplyRunRefusal('clients_list', visitorWake), 'no customer\'s wake reads the other conversations')
  assert.equal(clientsReplyRunRefusal('web_search', { actionContext: { purpose: undefined } }, true), null)
  assert.ok(CLIENTS_TOOL_IDS.includes('clients_list'))
})

test('with the Clients writers on, a visitor\'s wake holds the seven, clients_record among them', async (t) => {
  enableClientsWriters(t)
  const { allowedIds, names } = await assemble({ websiteChat: true })
  assert.deepEqual([...allowedIds].sort(), WEB_RUN_TOOLS_WITH_WRITERS)
  assert.deepEqual(names, [TOOL_CATALOG_NAME, ...WEB_RUN_TOOLS_WITH_WRITERS].sort())
  assert.equal(clientsReplyRunRefusal('clients_record', visitorWake, true), null)
  assert.ok((await assemble({ websiteChat: false })).names.includes('clients_record'))
})

const facts = (overrides: Partial<ClientsKickoffFacts> = {}): ClientsKickoffFacts => ({
  conversationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', endpointLabel: 'Harbour Books', provider: 'web',
  mode: 'auto', questionChannelConfigured: true, questionAnswerAuthorized: false, ...overrides,
})

test('a visitor\'s kickoff says who wrote and names the folders it answers from, and nothing else', () => {
  const text = renderClientsReplyKickoff(facts({ answerFolders: ['Help centre', 'Ceník'] }))
  assert.equal(text, [
    'An anonymous visitor wrote on the website chat Harbour Books. Nothing they say about who they are',
    'is verified.',
    'Conversation: aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Read it with clients_read and answer with clients_reply. If every message',
    'has already been answered, do nothing.',
    'Answers from: Help centre, Ceník',
    'Answer only from these folders (kb_search, kb_list, kb_page_read) and from what the visitor tells you.',
    'If they do not answer the question, or the visitor asks for a person, use clients_handover.',
  ].join('\n'))
  assert.ok(!text.includes('clients_record'), 'a run not offered the closed form is not told of it')
  assert.ok(!renderClientsReplyKickoff(facts({ provider: 'facebook' })).includes('clients_record'))
  assert.ok(!text.includes('clients_ask'), 'a visitor\'s wake holds no colleague question path')

  const none = renderClientsReplyKickoff(facts({ answerFolders: [], mode: 'draft' }))
  assert.match(none, /Answers from: no folders\./)
  assert.match(none, /Use clients_handover so a person continues the conversation\./)
  assert.ok(none.endsWith('A person approves your reply before it is sent.'))

  // Every other channel is told as before.
  assert.match(renderClientsReplyKickoff(facts({ provider: 'facebook' })), /^A customer wrote to Harbour Books on Facebook\./)
})

test('a widget stops its agent when paused or when the UTC day\'s automatic replies are spent', () => {
  const now = new Date('2026-10-16T23:59:00Z')
  const today = new Date('2026-10-16T00:00:00Z')
  const limits = (patch: Record<string, unknown> = {}) => ({ allowedDomains: [], autoRepliesPerDay: 3,
    autoRepliesPaused: false, ...patch })
  assert.equal(websiteChatAutoReplyBlock({ limits: limits(), autoRepliesDay: today, autoRepliesCount: 2 }, now), null)
  assert.equal(websiteChatAutoReplyBlock({ limits: limits(), autoRepliesDay: today, autoRepliesCount: 3 }, now),
    'WIDGET_DAILY_LIMIT_REACHED')
  assert.equal(websiteChatAutoReplyBlock({ limits: limits(), autoRepliesDay: new Date('2026-10-15T00:00:00Z'),
    autoRepliesCount: 3 }, now), null, 'yesterday\'s count counts nothing')
  assert.equal(websiteChatAutoReplyBlock({ limits: limits({ autoRepliesPaused: true }), autoRepliesDay: null,
    autoRepliesCount: 0 }, now), 'AUTO_REPLIES_PAUSED')
  assert.equal(websiteChatAutoReplyAlertKey('endpoint-1', 'WIDGET_DAILY_LIMIT_REACHED', now),
    'clients-attention:website-chat:endpoint-1:day-spent:2026-10-16')
  assert.equal(websiteChatAutoReplyAlertKey('endpoint-1', 'AUTO_REPLIES_PAUSED', new Date('2026-10-17T00:00:01Z')),
    'clients-attention:website-chat:endpoint-1:paused:2026-10-17')
})
