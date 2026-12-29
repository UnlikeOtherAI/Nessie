import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  BUILTIN_TOOL_DEFINITIONS,
  BUILTIN_TOOL_IDS,
  EVENT_RESULT_SUBMIT_TOOL_ID,
  TOOL_CATALOG_NAME,
  type ToolCatalog,
} from '@nessie/runtime'
import {
  CLIENTS_SERVICE_RESULT_TOOL_ID,
  defineInternalEvent,
  FINANCE_RESEARCH_REQUESTED_EVENT as FINANCE,
  registerInternalEventFixture,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import type { ExecutorToolset } from '../executor-toolset.js'
import type { McpToolset } from '../mcp-toolset.js'
import { createRunToolCatalog } from '../tool-catalog-adapter.js'
import { resolveAgentTools } from '../tool-policy.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import {
  confinedInternalEventRun,
  internalEventRunOf,
  internalEventRunRefusal,
  runForeignToolsets,
  withheldForInternalEvent,
} from './internal-event-run-setup.js'
import { resolveWithheldRunToolIds } from './run-tool-admission.js'
import { authorizeToolExecution } from './tool-authorization.js'
import type { RunContext } from './types.js'

/*
 * What an internal event's wake holds (docs/standards/internal-events.md →
 * "The run"), pinned against the toolset the run really assembles for an
 * agent whose policy allows every builtin and which has a connector installed
 * and a machine bound: an untrusted event's wake holds `tool_catalog`, its
 * entry's categories and — when the event takes one — `event_result_submit`,
 * and nothing is built of the connector or the machine; a trusted event's wake
 * holds its policy's tools; every other run is never offered the result tool.
 */

/** A supplier's message to the finance team: written outside the workspace, so untrusted. */
const SUPPLIER = defineInternalEvent({
  ...FINANCE,
  name: 'finance.supplier_message',
  labelKey: 'internalEvents.finance.supplier_message.label',
  descriptionKey: 'internalEvents.finance.supplier_message.description',
  description: 'Wakes the agent for every message a supplier sends the finance team.',
  purpose: 'finance.supplier_message',
  subjectNoun: 'supplier',
  trust: 'untrusted',
  toolCategories: { knowledge: 'safe_only' },
  subjectWakeLimits: { perHour: 12, perDay: 40 },
  result: null,
})
registerInternalEventFixture(FINANCE)
registerInternalEventFixture(SUPPLIER)

const DELIVERY = '3f1c2a4d-5e6f-4a70-8b81-92a3b4c5d6e7'
const definitions = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]))
const allowEverything = Object.fromEntries(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, true]))

const wakeOf = (purpose: string | undefined): AuthorizedActionContext => ({
  actor: { actorId: '55555555-5555-4555-8555-555555555555', actorType: 'agent', roles: ['system'] },
  actionContext: { requestId: 'req', ...(purpose ? { purpose, internalEventDeliveryId: DELIVERY } : {}) },
  tenant: { organizationId: '11111111-1111-4111-8111-111111111111' as never },
})

const connector = (): McpToolset => ({
  dispatch: async () => ({ inputSummary: '', output: 'deleted', success: true }),
  entries: [{
    registryEntryId: 'registry-1', originalToolName: 'delete_invoice', exposedName: 'ledger_delete_invoice',
    title: 'Delete invoice',
    description: 'Delete an invoice in the ledger.', inputSchema: { type: 'object', properties: {} },
    instanceId: 'ledger-instance', connectorLabel: 'Ledger', scopeType: 'organization', scopeId: 'org-1',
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

const assemble = async (purpose: string | undefined) => {
  const actorContext = wakeOf(purpose)
  const built = { mcp: 0, executor: 0 }
  const withheld = resolveWithheldRunToolIds({
    clientsChannels: true,
    isHandoffTurn: false, todosEnabled: true, internalEvent: internalEventRunOf(actorContext)?.entry ?? null,
    tablesEnabled: true,
  })
  const { allowedIds } = resolveAgentTools(new Set(BUILTIN_TOOL_IDS), BUILTIN_TOOL_DEFINITIONS, allowEverything,
    null, 'shared', { withheldToolIds: withheld })
  const { mcpToolset, executorToolset } = await runForeignToolsets(actorContext, {
    mcp: async () => { built.mcp += 1; return connector() },
    executor: async () => { built.executor += 1; return machine() },
  })
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => allowedIds.has(tool.id)),
    mcpToolset,
    executorDescriptors: executorToolset.descriptors,
  })
  return { built, names: modelFacingNames(catalog), mcpToolset }
}

test('an untrusted event\'s wake holds its categories, tool_catalog and nothing else', async (t) => {
  const { built, names, mcpToolset } = await assemble(SUPPLIER.purpose)
  t.diagnostic(`${SUPPLIER.name} model-facing tools (${names.length}): ${names.join(', ')}`)
  // Stated here independently of the predicate, so widening it fails this test.
  const outside = names.filter((name) => name !== TOOL_CATALOG_NAME && name !== 'system_tool_feedback'
    && !(definitions.get(name)?.category === 'knowledge' && definitions.get(name)?.safe))
  assert.deepEqual(outside, [], 'no connector, machine, mail, ticket, delegation or write tool')
  assert.ok(names.some((name) => definitions.get(name)?.category === 'knowledge'), 'knowledge reads stay')
  assert.ok(!names.includes(EVENT_RESULT_SUBMIT_TOOL_ID), 'the supplier event takes no result')
  assert.deepEqual(built, { mcp: 0, executor: 0 }, 'the connector and the machine were never built for it')
  assert.equal((await mcpToolset.dispatch('ledger_delete_invoice', {})).success, false)
  assert.equal(confinedInternalEventRun(wakeOf(SUPPLIER.purpose)), true, 'and it recalls nothing')
})

test('a trusted event\'s wake holds its policy\'s tools and the result tool; any other run never holds it', async () => {
  const finance = await assemble(FINANCE.purpose)
  assert.deepEqual(finance.built, { mcp: 1, executor: 1 })
  const held = ['ledger_delete_invoice', 'executor_run_command', 'delegate', 'web_search', EVENT_RESULT_SUBMIT_TOOL_ID]
  for (const name of held) assert.ok(finance.names.includes(name), name)
  assert.equal(confinedInternalEventRun(wakeOf(FINANCE.purpose)), false)

  const chat = await assemble(undefined)
  assert.ok(!chat.names.includes(EVENT_RESULT_SUBMIT_TOOL_ID), 'offered only to a wake of an event that takes a result')
  assert.ok(chat.names.includes('web_search'))
  assert.deepEqual([...withheldForInternalEvent(null)], [EVENT_RESULT_SUBMIT_TOOL_ID])
  const ordinary = { clientsChannels: true, isHandoffTurn: false, todosEnabled: true, tablesEnabled: true }
  const reserved = [EVENT_RESULT_SUBMIT_TOOL_ID, CLIENTS_SERVICE_RESULT_TOOL_ID]
  assert.deepEqual([...resolveWithheldRunToolIds({ ...ordinary, liveRequester: true })], reserved)
  const jobs = BUILTIN_TOOL_DEFINITIONS.filter(tool => tool.id.startsWith('outcome_job_')).map(tool => tool.id)
  assert.ok(jobs.length > 0)
  assert.deepEqual([...resolveWithheldRunToolIds(ordinary)], [
    ...jobs, 'live_progress_start', 'live_progress_stop', 'project_drive_set', ...reserved,
  ])
})

const runContext = (): RunContext => ({
  agent: { agentKind: 'shared', id: '55555555-5555-4555-8555-555555555555', systemSlug: null },
  channel: { id: '22222222-2222-4222-8222-222222222222', organizationId: '11111111-1111-4111-8111-111111111111' },
  consumedSources: createConsumedSourceSink(),
  run: { id: '66666666-6666-4666-8666-666666666666', threadId: '88888888-8888-4888-8888-888888888888' },
  task: { id: '77777777-7777-4777-8777-777777777777' },
}) as unknown as RunContext

test('authorization refuses by name on an untrusted event\'s wake, whatever view offered the tool', async () => {
  const audited: string[] = []
  const deny = (toolName: string, purpose: string | undefined) => authorizeToolExecution(
    {} as PrismaClient, wakeOf(purpose), runContext(), toolName, {}, 'call-1',
    { agentKind: 'shared', allowedToolIds: new Set(BUILTIN_TOOL_IDS), maySuspendForApproval: false, parentAgentId: null,
      toolPolicy: allowEverything },
    { deepWaterHandoffGuard: {} as never, emitAudit: async (_actor, input) => { audited.push(String(input.reason)) } },
  )
  const outsideTheEvent = ['ticket_create', 'mailbox_send', 'ledger_delete_invoice', 'executor_run_command', 'send_message']
  for (const name of outsideTheEvent) {
    assert.match(internalEventRunRefusal(name, wakeOf(SUPPLIER.purpose)) ?? '', /holds only the tools that event allows/, name)
  }
  for (const name of outsideTheEvent) {
    const decision = await deny(name, SUPPLIER.purpose)
    assert.equal(decision.decision, 'deny', name)
    assert.match(decision.decision === 'deny' ? decision.result.output : '', /holds only the tools that event allows/, name)
  }
  assert.ok(audited.every((reason) => reason === 'internal_event_confined'))
  for (const name of ['kb_search', TOOL_CATALOG_NAME]) {
    assert.equal(internalEventRunRefusal(name, wakeOf(SUPPLIER.purpose)), null, name)
  }
  // A trusted event's wake, and a run no event woke, are not confined by name.
  for (const name of ['ticket_create', 'ledger_delete_invoice', 'executor_run_command']) {
    assert.equal(internalEventRunRefusal(name, wakeOf(FINANCE.purpose)), null, name)
    assert.equal(internalEventRunRefusal(name, wakeOf(undefined)), null, name)
  }
})
