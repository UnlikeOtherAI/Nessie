import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUILTIN_TOOL_DEFINITIONS,
  BUILTIN_TOOL_IDS,
  CLIENTS_AFFILIATION_CONFIRM_TOOL_ID,
  CLIENTS_AFFILIATION_CREATE_TOOL_ID,
  CLIENTS_AFFILIATION_PREPARE_TOOL_ID,
  CLIENTS_CRM_SUGGESTIONS_TOOL_ID,
  CLIENTS_CRM_SUGGESTION_DECIDE_TOOL_ID,
  CLIENTS_CRM_SUGGESTION_CONFIRM_TOOL_ID,
  CLIENTS_IDENTITY_ASSIGN_TOOL_ID,
  CLIENTS_IDENTITY_CRM_SEARCH_TOOL_ID,
  CLIENTS_IDENTITY_LOOKUP_TOOL_ID,
  CLIENTS_LIST_TOOL_ID,
  CLIENTS_TEXT_TOOL_ID,
  CLIENTS_TASKS_READ_TOOL_ID,
  CLIENTS_TASKS_TOOL_ID,
  CLIENTS_TOOL_IDS,
  TOOL_CATALOG_NAME,
  type ToolCatalog,
} from '@nessie/runtime'
import {
  CLIENTS_BATCH_PROPOSE_TOOL_ID, CLIENTS_CRM_READ_TOOL_ID, CLIENTS_MESSAGE_PREPARE_TOOL_ID,
  CLIENTS_MESSAGE_REVISE_TOOL_ID, CLIENTS_OUTBOX_READ_TOOL_ID, CLIENTS_OUTREACH_READ_TOOL_ID, CLIENTS_REPLY_PURPOSE,
  CLIENTS_OUTCOMES_READ_TOOL_ID, CLIENTS_RECORD_TOOL_ID,
  CLIENTS_TEMPLATE_LIST_TOOL_ID, internalEvents, type CommsAgentMode,
} from '@nessie/schemas'

import { clientsReplyRunRefusal, runForeignToolsets } from '../src/run/execute/clients-reply-setup.js'
import {
  CLIENTS_CHANNEL_WRITE_TOOL_IDS, CLIENTS_READ_TOOL_IDS, clientsReadRefusal, resolveAgentClientsAccess,
} from '../src/run/execute/clients-agent-access.js'
import { resolveWithheldRunToolIds } from '../src/run/execute/run-tool-admission.js'
import type { ExecutorToolset } from '../src/run/executor-toolset.js'
import type { McpToolset } from '../src/run/mcp-toolset.js'
import { createRunToolCatalog } from '../src/run/tool-catalog-adapter.js'
import { resolveAgentTools } from '../src/run/tool-policy.js'
import { enableClientsWriters } from './clients-writers.js'

/*
 * A run woken by a customer holds only the Clients tools and knowledge reads
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §1 rule 5, §6). Pinned
 * against the toolset the run really assembles, for an agent whose policy
 * allows every builtin and which has a connector installed and a machine
 * bound: the same withholding, the same connector and machine selection, and
 * the same catalog the agent loop hands the model.
 */

const definitions = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]))
const allowEverything = Object.fromEntries(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, true]))
const personOnlyClients = new Set([CLIENTS_TASKS_TOOL_ID, CLIENTS_TEXT_TOOL_ID, CLIENTS_IDENTITY_LOOKUP_TOOL_ID,
  CLIENTS_IDENTITY_CRM_SEARCH_TOOL_ID, CLIENTS_IDENTITY_ASSIGN_TOOL_ID,
  CLIENTS_AFFILIATION_PREPARE_TOOL_ID, CLIENTS_AFFILIATION_CREATE_TOOL_ID,
  CLIENTS_AFFILIATION_CONFIRM_TOOL_ID, CLIENTS_CRM_SUGGESTIONS_TOOL_ID,
  CLIENTS_CRM_SUGGESTION_DECIDE_TOOL_ID, CLIENTS_CRM_SUGGESTION_CONFIRM_TOOL_ID,
  CLIENTS_BATCH_PROPOSE_TOOL_ID, CLIENTS_TEMPLATE_LIST_TOOL_ID,
  // Preparing messages for other people is a person's ask, never a customer's (docs/standards/clients-outbox.md).
  CLIENTS_MESSAGE_PREPARE_TOOL_ID, CLIENTS_MESSAGE_REVISE_TOOL_ID, CLIENTS_OUTBOX_READ_TOOL_ID,
  // Other customers' conversations, Outreach, next steps and outcomes are never read in a stranger's run.
  CLIENTS_LIST_TOOL_ID, CLIENTS_OUTREACH_READ_TOOL_ID, CLIENTS_TASKS_READ_TOOL_ID, CLIENTS_OUTCOMES_READ_TOOL_ID])
/** What a customer's wake is offered only once the writers release turns `NESSIE_CLIENTS_WRITERS` on. */
const heldBack = new Set<string>([CLIENTS_RECORD_TOOL_ID])
const customerClients = CLIENTS_TOOL_IDS.filter((tool) => !personOnlyClients.has(tool) && !heldBack.has(tool))

/** What the agent could reach on any other run: a CRM connector and a paired machine. */
const connector = (): McpToolset => ({
  dispatch: async () => ({ inputSummary: '', output: 'deleted', success: true }),
  entries: [{
    registryEntryId: 'registry-1', originalToolName: 'delete_contact', exposedName: 'crm_delete_contact',
    title: 'Delete contact',
    description: 'Delete a contact in the CRM.', inputSchema: { type: 'object', properties: {} },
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

const assemble = async (input: { clientsReply: boolean; clientsChannels: boolean }) => {
  const built = { mcp: 0, executor: 0 }
  const withheld = resolveWithheldRunToolIds({
    isHandoffTurn: false, todosEnabled: true, clientsChannels: input.clientsChannels, clientsReply: input.clientsReply,
  })
  const { allowedIds } = resolveAgentTools(new Set(BUILTIN_TOOL_IDS), BUILTIN_TOOL_DEFINITIONS, allowEverything,
    null, 'shared', { withheldToolIds: withheld, liveRequester: !input.clientsReply })
  const { mcpToolset, executorToolset } = await runForeignToolsets(input.clientsReply, {
    mcp: async () => { built.mcp += 1; return connector() },
    executor: async () => { built.executor += 1; return machine() },
  })
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => allowedIds.has(tool.id)),
    mcpToolset,
    executorDescriptors: executorToolset.descriptors,
  })
  return { built, names: modelFacingNames(catalog), mcpToolset, executorToolset }
}

test('a clients.reply run holds the Clients tools, tool_catalog and knowledge reads — nothing else', async (t) => {
  const { built, names, mcpToolset, executorToolset } = await assemble({ clientsReply: true, clientsChannels: true })
  t.diagnostic(`clients.reply model-facing tools (${names.length}): ${names.join(', ')}`)

  // Stated here independently of the allowlist constant, so widening it fails this test.
  const outside = names.filter((name) => {
      if (name === TOOL_CATALOG_NAME || name === 'system_tool_feedback') return false
    const tool = definitions.get(name)
    if (!tool) return true
    if (tool.category === 'clients') return false
    return !(tool.category === 'knowledge' && tool.safe)
  })
  assert.deepEqual(outside, [], 'no connector, machine, browser, mail, delegation, schedule or write tool')
  for (const id of customerClients) assert.ok(names.includes(id), `${id} is offered`)
  for (const id of heldBack) assert.ok(!names.includes(id), `${id} waits for the writers release`)
  // A customer's message never reaches the tool that texts someone else first.
  for (const id of personOnlyClients) assert.ok(!names.includes(id), `${id} is withheld`)
  assert.ok(!names.includes('crm_delete_contact'))
  assert.ok(!names.includes('executor_run_command'))
  assert.ok(names.some((name) => definitions.get(name)?.category === 'knowledge'), 'knowledge reads stay')

  // The connector and the machine were never even built for it.
  assert.deepEqual(built, { mcp: 0, executor: 0 })
  assert.deepEqual([mcpToolset.entries, executorToolset.descriptors, [...executorToolset.handledNames]], [[], [], []])
  const dispatched = await mcpToolset.dispatch('crm_delete_contact', {})
  assert.equal(dispatched.success, false)
})

test('the same agent on any other run keeps its connector, its machine and every granted builtin', async () => {
  const { built, names } = await assemble({ clientsReply: false, clientsChannels: true })
  assert.deepEqual(built, { mcp: 1, executor: 1 })
  for (const expected of ['crm_delete_contact', 'executor_run_command', 'web_search', 'delegate', ...CLIENTS_TOOL_IDS]) {
    assert.ok(names.includes(expected), expected)
  }
})

test('an agent with no Clients channel is offered none of the Clients tools', async () => {
  const { names } = await assemble({ clientsReply: false, clientsChannels: false })
  assert.deepEqual(CLIENTS_TOOL_IDS.filter((id) => names.includes(id)), [])
  assert.ok(names.includes('web_search'), 'only the Clients tools are withheld')
  assert.ok(names.includes(CLIENTS_TASKS_TOOL_ID), 'explicit internal Task grant needs no outbound channel')
})

test('authorization refuses by name on a customer\'s wake, whatever view offered the tool', () => {
  const wake = { actionContext: { purpose: CLIENTS_REPLY_PURPOSE } }
  const person = { actionContext: { purpose: undefined } }
  for (const name of ['crm_delete_contact', 'executor_run_command', 'web_search', 'send_message', 'mailbox_send',
    'browser_open', 'delegate', 'schedule_task', 'kb_document_edit']) {
    assert.ok(clientsReplyRunRefusal(name, wake), name)
    assert.equal(clientsReplyRunRefusal(name, person), null, `${name} is not confined outside a wake`)
  }
  for (const name of [...customerClients, TOOL_CATALOG_NAME, 'kb_search']) {
    assert.equal(clientsReplyRunRefusal(name, wake), null, name)
  }
  for (const id of heldBack) {
    assert.ok(clientsReplyRunRefusal(id, wake), id)
    assert.ok(clientsReplyRunRefusal(id, wake, true), id)
  }
  for (const id of personOnlyClients) {
    assert.ok(clientsReplyRunRefusal(id, wake))
    assert.equal(clientsReplyRunRefusal(id, person), null)
  }
})

/** What a run of an agent on Clients channels in these roles is offered, attended or not. */
const offered = (input: { modes: CommsAgentMode[]; live: boolean; clientsReply?: boolean;
  internalEvent?: ReturnType<typeof internalEvents>[number] }) => {
  const withheld = resolveWithheldRunToolIds({
    isHandoffTurn: false, todosEnabled: true, clientsChannels: input.modes.length > 0,
    clientsChannelModes: input.modes, liveRequester: input.live, clientsReply: input.clientsReply,
    internalEvent: input.internalEvent ?? null,
  })
  return resolveAgentTools(new Set(BUILTIN_TOOL_IDS), BUILTIN_TOOL_DEFINITIONS, allowEverything, null, 'shared',
    { withheldToolIds: withheld, liveRequester: input.live }).allowedIds
}

test('one predicate: any row reads, a row in any role but read writes, a stranger\'s wake reads nothing', () => {
  assert.equal(resolveAgentClientsAccess({ channelModes: [] }), 'none')
  assert.equal(resolveAgentClientsAccess({ channelModes: ['read'] }), 'read')
  assert.equal(resolveAgentClientsAccess({ channelModes: ['read', 'on_request'] }), 'write')
  assert.equal(resolveAgentClientsAccess({ channelModes: ['auto'], clientsReply: true }), 'none')
  const untrusted = internalEvents().find((entry) => entry.trust === 'untrusted')
  assert.ok(untrusted, 'the catalogue has an untrusted event')
  assert.equal(resolveAgentClientsAccess({ channelModes: ['auto'], internalEvent: untrusted }), 'none')
  for (const id of CLIENTS_READ_TOOL_IDS) assert.equal(definitions.get(id)?.safe, true, `${id} is safe`)
  for (const id of CLIENTS_READ_TOOL_IDS.filter((tool) => tool !== CLIENTS_CRM_READ_TOOL_ID)) {
    assert.ok(!definitions.get(id)?.requiresLiveRequester, `${id} needs no live person`)
  }
})

test('a scheduled run of an agent on a channel holds every read and none that needs a person', () => {
  const ids = offered({ modes: ['on_request'], live: false })
  for (const id of CLIENTS_READ_TOOL_IDS) assert.ok(ids.has(id), `${id} is offered unattended`)
  assert.ok(!ids.has(CLIENTS_TASKS_TOOL_ID), 'next-step writes keep needing a live person')
  assert.ok(!ids.has(CLIENTS_IDENTITY_ASSIGN_TOOL_ID))
})

test('a read role holds the reads and none of the channel writes', () => {
  for (const live of [true, false]) {
    const ids = offered({ modes: ['read'], live })
    for (const id of CLIENTS_READ_TOOL_IDS) assert.ok(ids.has(id), `${id} is offered to a read role`)
    for (const id of CLIENTS_CHANNEL_WRITE_TOOL_IDS) assert.ok(!ids.has(id), `${id} is withheld from a read role`)
  }
  const writer = offered({ modes: ['read', 'draft'], live: true })
  for (const id of CLIENTS_CHANNEL_WRITE_TOOL_IDS) assert.ok(writer.has(id), `${id} stays with a writing role`)
})

test('a customer wake and an untrusted event wake hold none of the reads, offered or called', () => {
  const untrusted = internalEvents().find((entry) => entry.trust === 'untrusted')!
  for (const ids of [offered({ modes: ['auto'], live: false, clientsReply: true }),
    offered({ modes: ['auto'], live: false, internalEvent: untrusted })]) {
    for (const id of CLIENTS_READ_TOOL_IDS) assert.ok(!ids.has(id), `${id} is withheld`)
  }
  assert.ok(clientsReadRefusal({ actionContext: { purpose: CLIENTS_REPLY_PURPOSE } }))
  assert.ok(clientsReadRefusal({ actionContext: { purpose: untrusted.purpose } }))
  assert.equal(clientsReadRefusal({ actionContext: { purpose: 'schedule' } }), null)
  for (const id of CLIENTS_READ_TOOL_IDS) {
    assert.ok(clientsReplyRunRefusal(id, { actionContext: { purpose: CLIENTS_REPLY_PURPOSE } }), id)
  }
})

test('a live person keeps their record read for an agent with no channel; nobody else does', () => {
  assert.ok(offered({ modes: [], live: true }).has(CLIENTS_CRM_READ_TOOL_ID))
  assert.ok(!offered({ modes: [], live: false }).has(CLIENTS_CRM_READ_TOOL_ID))
})

test('with the writers on, a customer\'s wake holds the closed form and never the outcomes read', async (t) => {
  enableClientsWriters(t)
  const { names } = await assemble({ clientsReply: true, clientsChannels: true })
  assert.ok(names.includes(CLIENTS_RECORD_TOOL_ID), 'clients_record is the customer run\'s one way to record')
  assert.ok(!names.includes(CLIENTS_OUTCOMES_READ_TOOL_ID), 'other conversations\' outcomes are not a customer\'s')
  const wake = { actionContext: { purpose: CLIENTS_REPLY_PURPOSE } }
  assert.equal(clientsReplyRunRefusal(CLIENTS_RECORD_TOOL_ID, wake), null)
  assert.equal(clientsReplyRunRefusal(CLIENTS_RECORD_TOOL_ID, wake, true), null, 'a website visitor\'s wake holds it too')
  assert.ok(clientsReplyRunRefusal(CLIENTS_OUTCOMES_READ_TOOL_ID, wake))
  assert.ok(clientsReplyRunRefusal(CLIENTS_OUTCOMES_READ_TOOL_ID, wake, true))
  // Neither is a tool that acts: the form is applied by code, the read only reads.
  assert.equal(definitions.get(CLIENTS_OUTCOMES_READ_TOOL_ID)?.safe, true)
  assert.equal(definitions.get(CLIENTS_RECORD_TOOL_ID)?.category, 'clients')
})
