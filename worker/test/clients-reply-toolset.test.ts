import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  BUILTIN_TOOL_DEFINITIONS,
  BUILTIN_TOOL_IDS,
  CLIENTS_TOOL_IDS,
  TOOL_CATALOG_NAME,
  type ToolCatalog,
} from '@nessie/runtime'
import { CLIENTS_CUSTOMER_MESSAGE_EVENT, CLIENTS_REPLY_PURPOSE } from '@nessie/schemas'

import { internalEventRunRefusal, runForeignToolsets } from '../src/run/execute/internal-event-run-setup.js'
import { resolveWithheldRunToolIds } from '../src/run/execute/run-tool-admission.js'
import type { ExecutorToolset } from '../src/run/executor-toolset.js'
import type { McpToolset } from '../src/run/mcp-toolset.js'
import { createRunToolCatalog } from '../src/run/tool-catalog-adapter.js'
import { resolveAgentTools } from '../src/run/tool-policy.js'

/*
 * A run woken by a customer — a wake of `clients.customer_message`, an
 * untrusted internal event — holds only the Clients tools and the knowledge
 * reads its entry allows, and never `document_read`
 * (docs/plans/2026-09-28-comms/event-triggers.md §7, §12 "Decided"). Pinned
 * against the toolset the run really assembles, for an agent whose policy
 * allows every builtin and which has a connector installed and a machine
 * bound: the same withholding, the same connector and machine selection, and
 * the same catalog the agent loop hands the model — one confinement, the
 * entry's, and one refusal reason.
 */

const definitions = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]))
const allowEverything = Object.fromEntries(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, true]))

const WAKE = { actionContext: { purpose: CLIENTS_REPLY_PURPOSE, internalEventDeliveryId: randomUUID() } }
const PERSON = { actionContext: { purpose: undefined } }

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

const assemble = async (input: { wake: boolean; clientsReach: boolean }) => {
  const built = { mcp: 0, executor: 0 }
  const withheld = resolveWithheldRunToolIds({
    isHandoffTurn: false, todosEnabled: true, clientsReach: input.clientsReach,
    internalEvent: input.wake ? CLIENTS_CUSTOMER_MESSAGE_EVENT : null,
  })
  const { allowedIds } = resolveAgentTools(new Set(BUILTIN_TOOL_IDS), BUILTIN_TOOL_DEFINITIONS, allowEverything,
    null, 'shared', { withheldToolIds: withheld })
  const { mcpToolset, executorToolset } = await runForeignToolsets(input.wake ? WAKE : PERSON, {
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
  const { built, names, mcpToolset, executorToolset } = await assemble({ wake: true, clientsReach: true })
  t.diagnostic(`clients.reply model-facing tools (${names.length}): ${names.join(', ')}`)

  // Stated here independently of the entry, so widening it fails this test.
  const outside = names.filter((name) => {
    if (name === TOOL_CATALOG_NAME) return false
    const tool = definitions.get(name)
    if (!tool) return true
    if (tool.category === 'clients') return false
    return !(tool.category === 'knowledge' && tool.safe)
  })
  assert.deepEqual(outside, [], 'no connector, machine, browser, mail, delegation, schedule or write tool')
  for (const id of CLIENTS_TOOL_IDS) assert.ok(names.includes(id), `${id} is offered`)
  assert.ok(!names.includes('crm_delete_contact'))
  assert.ok(!names.includes('executor_run_command'))
  assert.ok(!names.includes('document_read'), 'a read that records no source is excluded by name')
  assert.ok(names.some((name) => definitions.get(name)?.category === 'knowledge'), 'knowledge reads stay')

  // The connector and the machine were never even built for it.
  assert.deepEqual(built, { mcp: 0, executor: 0 })
  assert.deepEqual([mcpToolset.entries, executorToolset.descriptors, [...executorToolset.handledNames]], [[], [], []])
  const dispatched = await mcpToolset.dispatch('crm_delete_contact', {})
  assert.equal(dispatched.success, false)
})

test('the same agent on any other run keeps its connector, its machine and every granted builtin', async () => {
  const { built, names } = await assemble({ wake: false, clientsReach: true })
  assert.deepEqual(built, { mcp: 1, executor: 1 })
  for (const expected of [
    'crm_delete_contact', 'executor_run_command', 'web_search', 'delegate', 'document_read', ...CLIENTS_TOOL_IDS,
  ]) {
    assert.ok(names.includes(expected), expected)
  }
})

test('a run that reaches no Clients channel is offered none of the four tools', async () => {
  const { names } = await assemble({ wake: false, clientsReach: false })
  assert.deepEqual(CLIENTS_TOOL_IDS.filter((id) => names.includes(id)), [])
  assert.ok(names.includes('web_search'), 'only the Clients tools are withheld')
})

test('authorization refuses by name on a customer\'s wake, document_read included, whatever view offered the tool', () => {
  for (const name of ['document_read', 'crm_delete_contact', 'executor_run_command', 'web_search', 'send_message',
    'mailbox_send', 'browser_open', 'delegate', 'schedule_task', 'kb_document_edit', 'ticket_create']) {
    assert.ok(internalEventRunRefusal(name, WAKE), name)
    assert.equal(internalEventRunRefusal(name, PERSON), null, `${name} is not confined outside a wake`)
  }
  for (const name of [...CLIENTS_TOOL_IDS, TOOL_CATALOG_NAME, 'kb_search']) {
    assert.equal(internalEventRunRefusal(name, WAKE), null, name)
  }
})
