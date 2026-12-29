import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, EVENT_RESULT_SUBMIT_TOOL_ID, TODO_TOOL_DEFINITIONS, CAPABILITY_USE_TOOL_ID } from '@nessie/runtime'
import { CLIENTS_SERVICE_RESULT_TOOL_ID, TICKET_WORK_PURPOSE } from '@nessie/schemas'

import { authorizeToolCall, resolveAgentTools } from '../tool-policy.js'
import {
  holdsProjectWriteTools,
  isProjectDelegatedRun,
  resolveProjectDelegatedToolIds,
  resolveWithheldRunToolIds,
} from './run-tool-admission.js'
import { ticketWorkToolRefusal } from './ticket-work-setup.js'

const TODO_IDS = TODO_TOOL_DEFINITIONS.map((tool) => tool.id)

test('specialist project work retains only its own granted project tools and original user actor', () => {
  const facts = {
    agentKind: 'shared', channelProjectId: 'project', actorType: 'user',
    interactive: false, purpose: 'agent.specialist_delegation',
  }
  assert.equal(isProjectDelegatedRun(facts), true)
  assert.equal(isProjectDelegatedRun({ ...facts, actorType: 'agent' }), false)
  assert.equal(isProjectDelegatedRun({ ...facts, channelProjectId: null }), false)
  const allowed = resolveProjectDelegatedToolIds(true, {
    ticket_read: true, agent_create: true, project_operator: true,
  })
  // Ticket readers inherit Checklist and Evals reads, without their writers or private to-dos.
  assert.deepEqual([...allowed], ['ticket_read', 'ticket_checklist_read', 'ticket_evals_read'])
  assert.equal(resolveProjectDelegatedToolIds(true, null).size, 0)
})

// `event_result_submit` belongs to an internal event's wake alone
// (`internal-event-run-setup.ts`), and `clients_service_result` to a customer
// service's run alone (`clients-service-setup.ts`), so every other run withholds both.
test('an ordinary turn of a to-do agent withholds nothing but the two result tools', () => {
  assert.deepEqual(
    [...resolveWithheldRunToolIds({ clientsChannels: true, isHandoffTurn: false, todosEnabled: true,
      liveRequester: true, tablesEnabled: true })],
    [EVENT_RESULT_SUBMIT_TOOL_ID, CLIENTS_SERVICE_RESULT_TOOL_ID],
  )
})

test('a DeepWater launch turn withholds delegate, and a to-do-disabled agent its to-do builtins', () => {
  assert.deepEqual(
    [...resolveWithheldRunToolIds({ clientsChannels: true, isHandoffTurn: true, todosEnabled: true,
      liveRequester: true, tablesEnabled: true })],
    ['delegate', CAPABILITY_USE_TOOL_ID, EVENT_RESULT_SUBMIT_TOOL_ID, CLIENTS_SERVICE_RESULT_TOOL_ID],
  )
  assert.deepEqual(
    [...resolveWithheldRunToolIds({ clientsChannels: true, isHandoffTurn: false, todosEnabled: false,
      liveRequester: true, tablesEnabled: true })].sort(),
    [...TODO_IDS, EVENT_RESULT_SUBMIT_TOOL_ID, CLIENTS_SERVICE_RESULT_TOOL_ID].sort(),
  )
})

const resolve = (withheldToolIds: ReadonlySet<string>, policy: Record<string, boolean>) =>
  resolveAgentTools(
    new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id)),
    BUILTIN_TOOL_DEFINITIONS,
    policy,
    null,
    'shared',
    { withheldToolIds },
  )

test('a withheld tool is absent from catalog admission', () => {
  const withheld = resolveWithheldRunToolIds({ clientsChannels: true, isHandoffTurn: true, todosEnabled: false })
  const policy = Object.fromEntries(['delegate', ...TODO_IDS, 'send_message'].map((id) => [id, true]))
  const resolved = resolve(withheld, policy)

  for (const id of withheld) {
    assert.equal(resolved.allowedIds.has(id), false, `${id} is not allowed`)
  }
  assert.ok(resolved.allowedIds.has('send_message'))
})

test('ticket.work runs withhold person-only app tools and unavailable dev build tools from catalog admission', () => {
  const unavailable = ['app_search', 'app_connect_request', 'dev_builds', 'dev_build_read']
  const onTicket = resolveWithheldRunToolIds({
    clientsChannels: true, isHandoffTurn: false, todosEnabled: true, liveRequester: false, ticketWork: true,
  })
  const outside = resolveWithheldRunToolIds({
    clientsChannels: true, isHandoffTurn: false, todosEnabled: true, liveRequester: true, ticketWork: false,
  })
  for (const id of unavailable) {
    assert.equal(onTicket.has(id), true, `${id} must be withheld in ticket.work`)
    assert.equal(outside.has(id), false, `${id} must remain available outside ticket.work`)
  }
  const ticketActor = {
    actionContext: { requestId: 'ticket-tool-admission', purpose: TICKET_WORK_PURPOSE },
  } as Parameters<typeof ticketWorkToolRefusal>[1]
  assert.ok(ticketWorkToolRefusal('app_search', ticketActor))
  assert.ok(ticketWorkToolRefusal('app_connect_request', ticketActor))
})

test('unattached scheduled runs get no outcome job setup or approval instructions', () => {
  const run = { clientsChannels: true, isHandoffTurn: false, todosEnabled: true, liveRequester: false }
  const withheld = resolveWithheldRunToolIds(run)
  const bound = resolveWithheldRunToolIds({ ...run, outcomeJobId: 'existing-job' })
  for (const tool of BUILTIN_TOOL_DEFINITIONS.filter(def => def.id.startsWith('outcome_job_'))) {
    assert(withheld.has(tool.id), tool.id)
  }
  assert.equal(bound.has('outcome_job_artifact'), false)
  assert.equal(resolveWithheldRunToolIds({ ...run, liveRequester: true }).has('outcome_job_approve'), false)
})

test('a bounded Designer can return an inert job proposal without setup writes', () => {
  const withheld = resolveWithheldRunToolIds({ clientsChannels: true, isHandoffTurn: false, todosEnabled: true,
    outcomeDesign: true })
  assert.equal(withheld.has('outcome_job_propose'), false)
  assert.equal(withheld.has('agent_create'), true)
  assert.equal(withheld.has('outcome_job_approve'), true)
  const resolved = resolve(withheld, { outcome_job_propose: true, agent_create: true })
  assert.equal(resolved.allowedIds.has('outcome_job_propose'), true)
  assert.equal(resolved.allowedIds.has('agent_create'), false)
})

test('nothing withheld leaves delegate and the to-do builtins where the policy put them', () => {
  const resolved = resolve(new Set(), Object.fromEntries(['delegate', ...TODO_IDS].map((id) => [id, true])))
  for (const id of ['delegate', ...TODO_IDS]) {
    assert.ok(resolved.allowedIds.has(id), `${id} is allowed`)
  }
})

// F16: memory recall narrows on whether the run was offered a lent project
// tool that writes — not on what the policy says, nor on a read-only loan.
test('only a lent, offered, non-safe project tool counts as a project write', () => {
  const readOnly = resolveProjectDelegatedToolIds(true, { ticket_list: true, ticket_read: true })
  assert.equal(holdsProjectWriteTools(readOnly, new Set(readOnly)), false)

  const writes = resolveProjectDelegatedToolIds(true, { ticket_create: true, ticket_list: true })
  assert.equal(holdsProjectWriteTools(writes, new Set(writes)), true)
  // Lent but withheld from the offered toolset (a registry that disallows it).
  assert.equal(holdsProjectWriteTools(writes, new Set(['ticket_list'])), false)
  // Offered by another route (the Personal Assistant) but never lent.
  assert.equal(holdsProjectWriteTools(new Set(), new Set(['ticket_create'])), false)
  // No project delegation at all: nothing is lent whatever the policy grants.
  const none = resolveProjectDelegatedToolIds(false, { ticket_create: true })
  assert.equal(holdsProjectWriteTools(none, new Set(['ticket_create'])), false)
})

test('project search and document linking need independent grants on a person’s project turn', () => {
  const policy = { ticket_search: true, ticket_document_link_add: true, ticket_search_remote: true }
  const granted = resolveProjectDelegatedToolIds(true, policy)
  const enabled = new Set(BUILTIN_TOOL_DEFINITIONS.map(tool => tool.id))
  assert.equal(granted.has('ticket_search_remote'), false)
  for (const id of ['ticket_search', 'ticket_document_link_add']) {
    assert.ok(granted.has(id))
    assert.equal(authorizeToolCall(id, enabled, BUILTIN_TOOL_DEFINITIONS, policy, null, 'shared',
      { projectDelegatedToolIds: granted }).allowed, true)
    assert.equal(authorizeToolCall(id, enabled, BUILTIN_TOOL_DEFINITIONS, policy, null, 'shared',
      { projectDelegatedToolIds: new Set() }).allowed, false)
    assert.equal(resolveProjectDelegatedToolIds(true, { ticket_update: true }).has(id), false)
    assert.equal(resolveProjectDelegatedToolIds(true, { ...policy, [id]: false }).has(id), false)
    assert.equal(resolveProjectDelegatedToolIds(false, policy).has(id), false)
    assert.equal(resolveProjectDelegatedToolIds(true, policy, true).has(id), false)
  }
  assert.equal(holdsProjectWriteTools(granted, new Set(['ticket_search'])), false)
  assert.equal(holdsProjectWriteTools(granted, new Set(['ticket_document_link_add'])), true)
})
