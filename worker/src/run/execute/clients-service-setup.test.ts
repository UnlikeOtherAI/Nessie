import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  BUILTIN_TOOL_DEFINITIONS, BUILTIN_TOOL_IDS, CALENDAR_EVENT_CREATE_TOOL_ID, CALENDAR_FREEBUSY_TOOL_ID,
  TOOL_CATALOG_NAME,
} from '@nessie/runtime'
import {
  CLIENTS_REPLY_PURPOSE, CLIENTS_SERVICE_PURPOSE, CLIENTS_SERVICE_RESULT_TOOL_ID, type AuthorizedActionContext,
  type CommsServiceCapability,
} from '@nessie/schemas'

import { renderClientsServicePrompt } from '../../control/clients-service-prompt.js'
import type { McpToolset } from '../mcp-toolset.js'
import { createRunToolCatalog } from '../tool-catalog-adapter.js'
import { resolveAgentTools } from '../tool-policy.js'
import { clientsReplyRunHolds } from './clients-reply-setup.js'
import { clientsServiceRunRefusal } from './clients-service-confinement.js'
import {
  CLIENTS_SERVICE_NOT_A_SERVICE_RUN, buildClientsServiceApprovalHook, clientsServiceCalendarRefusal,
  clientsServiceRequestIdOf, clientsServiceRunHolds, clientsServiceWithheldToolIds, runClientsServiceForeignToolsets,
  runMaySuspend,
} from './clients-service-setup.js'
import { resolveWithheldRunToolIds } from './run-tool-admission.js'

/*
 * What a customer service's run holds (docs/standards/clients-services.md →
 * "The service run"), pinned against the toolset the run really assembles for
 * an agent whose policy allows every builtin and which has two connectors
 * installed: one capability, `tool_catalog` and `clients_service_result`,
 * nothing else — never a Clients tool, knowledge, memory, a card, a login or
 * secret verb, or a connector tool the service does not name.
 */

const INSTANCE = '0b6c3d7e-8f90-4a1b-9c2d-3e4f5a6b7c8d'
const OTHER_INSTANCE = '1c7d4e8f-9a01-4b2c-8d3e-4f5a6b7c8d9e'
const REQUEST = '2d8e5f9a-0b12-4c3d-9e4f-5a6b7c8d9e0f'
const allowEverything = Object.fromEntries(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, true]))

const BROWSER: CommsServiceCapability = { kind: 'team_browser', origins: ['https://booking.example.com'] }
const CONNECTOR: CommsServiceCapability = { kind: 'connector', instanceId: INSTANCE, toolNames: ['order_status'] }
const CALENDAR: CommsServiceCapability = {
  kind: 'calendar', accountId: INSTANCE, calendarId: 'bookings@example.com', operations: ['freebusy', 'create'],
}

const runOf = (purpose: string | undefined): AuthorizedActionContext => ({
  actor: { actorId: '55555555-5555-4555-8555-555555555555', actorType: 'agent', roles: ['system'] },
  actionContext: { requestId: 'req', ...(purpose ? { purpose } : {}),
    ...(purpose === CLIENTS_SERVICE_PURPOSE ? { clientsServiceRequestId: REQUEST } : {}) },
  tenant: { organizationId: '11111111-1111-4111-8111-111111111111' as never },
})

test('a service run\'s effort numbers are advice in its kickoff, and its per-call check counts nothing', async () => {
  const kickoff = renderClientsServicePrompt({ serviceName: 'Rezervace', procedure: 'Zarezervuj stůl.',
    channelLabel: 'Facebook', input: {}, capability: CONNECTOR, senderAddress: null })
  assert.match(kickoff, /under 40 tool calls and 10 minutes\. That is guidance, not a limit/)
  // The fake answers only the request read: a count of calls or a read of the run's start would throw.
  const prisma = { commsServiceRequest: {
    updateMany: async () => ({ count: 0 }),
    findFirst: async () => ({ id: REQUEST, status: 'running', runId: 'run', serviceRevision: 1,
      conversationId: 'conversation', organizationId: 'organisation',
      service: { id: 'service', name: 'Rezervace', revision: 1, pausedAt: null, capability: CONNECTOR } }),
  } } as unknown as PrismaClient
  assert.equal(await clientsServiceRunRefusal(prisma, { context: { run: { id: 'run' }, agent: { id: 'agent' } } as never,
    actorContext: runOf(CLIENTS_SERVICE_PURPOSE), toolName: 'shop_order_status', args: {},
    mcpTool: { instanceId: INSTANCE, originalToolName: 'order_status' } }), null)
})

const entry = (instanceId: string, originalToolName: string) => ({
  registryEntryId: `registry-${originalToolName}`, originalToolName, exposedName: `shop_${originalToolName}`,
  title: originalToolName, description: originalToolName, inputSchema: { type: 'object', properties: {} },
  instanceId, connectorLabel: 'Shop', scopeType: 'team', scopeId: 'team-1',
})

const connectors = (): McpToolset => ({
  dispatch: async (name) => ({ inputSummary: '', output: `ran ${name}`, success: true }),
  entries: [entry(INSTANCE, 'order_status'), entry(INSTANCE, 'order_cancel'), entry(OTHER_INSTANCE, 'order_status')],
  managedResearchToolNames: new Set(),
  timeoutErrorFor: () => null,
})

const assemble = async (capability: CommsServiceCapability) => {
  const service = { capability }
  const withheld = new Set([...clientsServiceWithheldToolIds(service), ...resolveWithheldRunToolIds({
    clientsChannels: true, isHandoffTurn: false, todosEnabled: true, clientsService: true })])
  const { allowedIds } = resolveAgentTools(new Set(BUILTIN_TOOL_IDS), BUILTIN_TOOL_DEFINITIONS, allowEverything,
    null, 'shared', { withheldToolIds: withheld })
  const built = { mcp: 0 }
  const { mcpToolset, executorToolset } = await runClientsServiceForeignToolsets(service, {
    mcp: async () => { built.mcp += 1; return connectors() },
  })
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => allowedIds.has(tool.id)),
    mcpToolset, executorDescriptors: executorToolset.descriptors,
  })
  const listed = JSON.parse(catalog.execute({ action: 'list' }).output) as { capabilities: Array<{ id: string }> }
  return { allowedIds, built, mcpToolset, executorToolset, capabilities: listed.capabilities.map((item) => item.id) }
}

test('a team-browser service run holds the cloud browser verbs, the result tool and nothing else', async () => {
  const { allowedIds, built, executorToolset } = await assemble(BROWSER)
  assert.deepEqual([...allowedIds].filter((id) => id !== 'system_tool_feedback').sort(), [
    'browser_act', 'browser_close', 'browser_control', 'browser_observe', 'browser_open', 'browser_tabs',
    CLIENTS_SERVICE_RESULT_TOOL_ID,
  ])
  assert.deepEqual(built, { mcp: 0 }, 'no connector is built for it')
  assert.deepEqual([executorToolset.descriptors, [...executorToolset.handledNames]], [[], []], 'no machine either')
})

test('a connector service run holds only the named tool of the named instance', async () => {
  const { allowedIds, built, mcpToolset } = await assemble(CONNECTOR)
  assert.deepEqual([...allowedIds].filter((id) => id !== 'system_tool_feedback'), [CLIENTS_SERVICE_RESULT_TOOL_ID])
  assert.equal(built.mcp, 1)
  assert.deepEqual(mcpToolset.entries.map((item) => [item.instanceId, item.originalToolName]),
    [[INSTANCE, 'order_status']])
  assert.equal((await mcpToolset.dispatch('shop_order_cancel', {})).success, false, 'an unnamed tool is refused')
  assert.equal((await mcpToolset.dispatch('shop_order_status', {})).success, true)
})

test('a calendar service run holds free/busy and, for create, event creation', async () => {
  const both = await assemble(CALENDAR)
  for (const id of [CALENDAR_FREEBUSY_TOOL_ID, CALENDAR_EVENT_CREATE_TOOL_ID]) assert.ok(both.allowedIds.has(id), id)
  const freebusyOnly = await assemble({ ...CALENDAR, operations: ['freebusy'] } as CommsServiceCapability)
  assert.ok(freebusyOnly.allowedIds.has(CALENDAR_FREEBUSY_TOOL_ID))
  assert.ok(!freebusyOnly.allowedIds.has(CALENDAR_EVENT_CREATE_TOOL_ID))
  assert.ok(!both.allowedIds.has('calendar_events_list'), 'no other calendar read')
})

test('a service run refuses by name the tools its capability does not hold', () => {
  const refusedEverywhere = ['clients_read', 'clients_reply', 'clients_service_request', 'browser_login_request',
    'browser_secret_request', 'browser_secret_fill', 'browser_download', 'kelpie_browser', 'kb_search',
    'memory_search', 'card_post', 'send_message', 'executor_run_command', 'web_fetch']
  for (const capability of [BROWSER, CONNECTOR, CALENDAR]) {
    for (const name of refusedEverywhere) {
      assert.equal(clientsServiceRunHolds({ capability }, name), false, `${capability.kind}: ${name}`)
    }
    assert.equal(clientsServiceRunHolds({ capability }, TOOL_CATALOG_NAME), true)
    assert.equal(clientsServiceRunHolds({ capability }, CLIENTS_SERVICE_RESULT_TOOL_ID), true)
  }
  assert.equal(clientsServiceRunHolds({ capability: CONNECTOR }, 'shop_order_cancel', entry(INSTANCE, 'order_cancel')),
    false, 'a connector tool the service does not name')
  assert.equal(clientsServiceRunHolds({ capability: CONNECTOR }, 'other_status', entry(OTHER_INSTANCE, 'order_status')),
    false, 'the same tool name on another instance')
  assert.equal(clientsServiceRunHolds(null, 'browser_open'), false, 'a request it cannot read holds nothing')
})

test('a calendar call is held to the named calendar, without guests or a conference link', () => {
  const calendar = CALENDAR as Extract<CommsServiceCapability, { kind: 'calendar' }>
  const event = { title: 'Table for 4', start: '2026-11-07T19:00:00+01:00', end: '2026-11-07T21:00:00+01:00' }
  assert.equal(clientsServiceCalendarRefusal(calendar, CALENDAR_EVENT_CREATE_TOOL_ID,
    { ...event, calendarId: 'bookings@example.com' }), null)
  assert.match(clientsServiceCalendarRefusal(calendar, CALENDAR_EVENT_CREATE_TOOL_ID, event) ?? '',
    /may only use calendar/, 'the default calendar is not the named one')
  assert.match(clientsServiceCalendarRefusal(calendar, CALENDAR_EVENT_CREATE_TOOL_ID,
    { ...event, calendarId: 'bookings@example.com', attendees: ['someone@example.com'] }) ?? '', /without attendees/)
  assert.match(clientsServiceCalendarRefusal(calendar, CALENDAR_EVENT_CREATE_TOOL_ID,
    { ...event, calendarId: 'bookings@example.com', addMeet: true }) ?? '', /conference link/)
  assert.match(clientsServiceCalendarRefusal(calendar, CALENDAR_FREEBUSY_TOOL_ID,
    { timeMin: event.start, timeMax: event.end, attendees: ['boss@example.com'] }) ?? '', /without attendees/)
})

test('the result tool belongs to a service run alone, and a customer\'s wake never holds it', async () => {
  assert.equal(clientsReplyRunHolds(CLIENTS_SERVICE_RESULT_TOOL_ID), false)
  assert.ok(resolveWithheldRunToolIds({ clientsChannels: true, isHandoffTurn: false, todosEnabled: true })
    .has(CLIENTS_SERVICE_RESULT_TOOL_ID))
  const refuse = (purpose: string | undefined) => clientsServiceRunRefusal({} as PrismaClient, {
    context: { run: { id: 'run' }, agent: { id: 'agent' } } as never, actorContext: runOf(purpose),
    toolName: CLIENTS_SERVICE_RESULT_TOOL_ID, args: {} })
  assert.equal(await refuse(undefined), CLIENTS_SERVICE_NOT_A_SERVICE_RUN)
  assert.equal(await refuse(CLIENTS_REPLY_PURPOSE), CLIENTS_SERVICE_NOT_A_SERVICE_RUN)
  assert.equal(clientsServiceRequestIdOf(runOf(CLIENTS_REPLY_PURPOSE)), null)
  assert.equal(clientsServiceRequestIdOf(runOf(CLIENTS_SERVICE_PURPOSE)), REQUEST)
})

test('a service run is never asked to wait for a person', async () => {
  assert.equal(runMaySuspend(runOf(CLIENTS_SERVICE_PURPOSE), false), false)
  assert.equal(runMaySuspend(runOf(undefined), false), true)
  assert.equal(runMaySuspend(runOf(undefined), true), false)
  const hook = buildClientsServiceApprovalHook(runOf(CLIENTS_SERVICE_PURPOSE))
  for (const name of ['browser_act', 'browser_control', CALENDAR_EVENT_CREATE_TOOL_ID]) {
    assert.deepEqual(await hook({ toolName: name }), { escalate: false }, name)
  }
  assert.equal(await hook({ toolName: 'mailbox_send' }), null, 'not its tool')
  assert.equal(await buildClientsServiceApprovalHook(runOf(undefined))({ toolName: 'browser_act' }), null,
    'any other run keeps its own gates')
})
