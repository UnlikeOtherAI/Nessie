import assert from 'node:assert/strict'
import test from 'node:test'

import { parseOrganizationId, parseTeamId, type CommsContactAgentRequest } from '@nessie/schemas'

import { runClientsIdentityTool } from './clients-identity-tool.js'

const ORGANIZATION = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const OTHER_TEAM = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'
const RUN = '55555555-5555-4555-8555-555555555555'
const USER = '66666666-6666-4666-8666-666666666666'
const CONTACT = '77777777-7777-4777-8777-777777777777'
const IDENTITY = '88888888-8888-4888-8888-888888888888'

const fixture = (changes: Record<string, unknown> = {}) => {
  const calls: CommsContactAgentRequest[] = []
  const context = {
    agentId: AGENT,
    actorContext: {
      actor: { actorType: 'user', actorId: USER },
      tenant: { organizationId: parseOrganizationId(ORGANIZATION), teamId: parseTeamId(TEAM) },
      actionContext: { requestId: 'request', agentId: AGENT, toolId: 'clients_identity_assign' },
    },
    channel: { organizationId: parseOrganizationId(ORGANIZATION), owningTeamId: TEAM },
    run: { id: RUN, interactive: true },
    toolCallId: 'tool-1',
    clientsIdentityOperation: async (request: CommsContactAgentRequest) => {
      calls.push(request)
      return { contactId: CONTACT, identityId: IDENTITY, revision: 2, target: null }
    },
    ...changes,
  }
  return { calls, context }
}

const assign = { contactId: CONTACT, identityId: IDENTITY, expectedRevision: 1,
  expectedTarget: null, target: { kind: 'business', provider: 'hubspot', objectId: '0-2',
    recordId: 'company-1' } }

test('the assign tool pins one request id to its run/tool call and sends exact revision and target', async () => {
  const { calls, context } = fixture()
  await runClientsIdentityTool('clients_identity_assign', context as never, assign)
  await runClientsIdentityTool('clients_identity_assign', context as never, assign)
  assert.equal(calls.length, 2)
  assert.equal(calls[0]!.action.operation, 'assign')
  if (calls[0]!.action.operation !== 'assign' || calls[1]!.action.operation !== 'assign') return
  assert.deepEqual(calls[0]!.action.assignment, calls[1]!.action.assignment)
  assert.equal(calls[0]!.action.assignment.expectedRevision, 1)
  assert.deepEqual(calls[0]!.action.assignment.target, assign.target)
  assert.match(calls[0]!.action.assignment.requestId, /^[0-9a-f-]{36}$/)
  context.toolCallId = 'tool-2'
  await runClientsIdentityTool('clients_identity_assign', context as never, assign)
  const third = calls[2]!.action
  assert.equal(third.operation, 'assign')
  if (third.operation === 'assign') {
    assert.notEqual(third.assignment.requestId, calls[0]!.action.assignment.requestId)
  }
})

test('lookup and CRM search carry only explicit structural choices', async () => {
  const { calls, context } = fixture()
  await runClientsIdentityTool('clients_identity_lookup', context as never, { query: '+447700900123' })
  await runClientsIdentityTool('clients_identity_crm_search', context as never,
    { kind: 'person', query: 'Jana' })
  assert.deepEqual(calls.map((call) => call.action), [
    { operation: 'identity_lookup', query: '+447700900123' },
    { operation: 'crm_search', kind: 'person', query: 'Jana' },
  ])
  await assert.rejects(runClientsIdentityTool('clients_identity_lookup', context as never, {}))
  assert.equal(calls.length, 2, 'invalid lookup never reaches API')
})

test('affiliation tools carry exact CRM records and stale-check versions', async () => {
  const { calls, context } = fixture()
  const pair = { provider: 'hubspot', personId: 'contact-5', businessId: 'company-9' }
  await runClientsIdentityTool('clients_affiliation_prepare', context as never, pair)
  await runClientsIdentityTool('clients_affiliation_create', context as never,
    { ...pair, authorityVersion: 'rev-7', schemaVersion: 'schema-4', title: 'Director',
      role: 'Board member', locationId: 'office-1', startDate: '2024-01-01', endDate: '2025-12-31' })
  await runClientsIdentityTool('clients_affiliation_confirm', context as never,
    { provider: 'hubspot', continuation: 'sealed-continuation' })
  assert.deepEqual(calls.map((call) => call.action), [
    { operation: 'affiliation_prepare', ...pair },
    { operation: 'affiliation_create', ...pair, authorityVersion: 'rev-7',
      schemaVersion: 'schema-4', title: 'Director', role: 'Board member',
      locationId: 'office-1', startDate: '2024-01-01', endDate: '2025-12-31' },
    { operation: 'affiliation_confirm', provider: 'hubspot', continuation: 'sealed-continuation' },
  ])
  await assert.rejects(runClientsIdentityTool('clients_affiliation_create', context as never,
    { ...pair, authorityVersion: 'rev-7' }))
  await assert.rejects(runClientsIdentityTool('clients_affiliation_create', context as never,
    { ...pair, authorityVersion: 'rev-7', schemaVersion: 'schema-4',
      startDate: '2026-04-31' }))
  await assert.rejects(runClientsIdentityTool('clients_affiliation_create', context as never,
    { ...pair, authorityVersion: 'rev-7', schemaVersion: 'schema-4',
      startDate: '2026-09-01', endDate: '2026-08-31' }))
  assert.equal(calls.length, 3, 'a create without its live schema version never reaches API')
})

test('a stale assignment is surfaced once; a new observed revision is a new tool call', async () => {
  const { calls, context } = fixture()
  const operationContext = context as {
    clientsIdentityOperation: (request: CommsContactAgentRequest) => Promise<unknown>
  }
  operationContext.clientsIdentityOperation = async (request: CommsContactAgentRequest) => {
    calls.push(request)
    if (calls.length === 1) throw new Error('CONTACT_CHANGED')
    return { revision: 4 }
  }
  await assert.rejects(runClientsIdentityTool('clients_identity_assign', context as never, assign),
    /CONTACT_CHANGED/)
  assert.equal(calls.length, 1, 'the worker does not silently retry a stale write')
  context.toolCallId = 'tool-after-fresh-lookup'
  await runClientsIdentityTool('clients_identity_assign', context as never,
    { ...assign, expectedRevision: 3 })
  const first = calls[0]!.action
  const next = calls[1]!.action
  assert.equal(first.operation, 'assign')
  assert.equal(next.operation, 'assign')
  if (first.operation === 'assign' && next.operation === 'assign') {
    assert.equal(next.assignment.expectedRevision, 3)
    assert.notEqual(next.assignment.requestId, first.assignment.requestId)
  }
})

test('a customer wake, another team and a non-interactive run never reach the API', async () => {
  for (const changes of [
    { actorContext: { ...fixture().context.actorContext,
      tenant: { organizationId: parseOrganizationId(ORGANIZATION), teamId: parseTeamId(OTHER_TEAM) } } },
    { run: { id: RUN, interactive: false } },
    { actorContext: { ...fixture().context.actorContext,
      actionContext: { requestId: 'request', purpose: 'clients.reply' } } },
  ]) {
    const { calls, context } = fixture(changes)
    await assert.rejects(runClientsIdentityTool('clients_identity_assign', context as never, assign),
      /person must request/i)
    assert.equal(calls.length, 0)
  }
})

test('an organisation-wide room can use its explicitly selected team', async () => {
  const { calls, context } = fixture({ channel: { organizationId: parseOrganizationId(ORGANIZATION),
    owningTeamId: null } })
  await runClientsIdentityTool('clients_identity_lookup', context as never, { query: 'test@example.com' })
  assert.equal(calls[0]?.actorContext.tenant.teamId, TEAM)
})


test('client task tools preserve separate reminder timing, assignments and optional change reasons', async () => {
  const { calls, context } = fixture()
  await runClientsIdentityTool('clients_tasks', context as never, { action: 'search',
    query: 'Synthetic', kind: 'business', cursor: 'opaque-next-search-page' })
  assert.deepEqual(calls.pop()?.action, { operation: 'client_task_search', search: {
    query: 'Synthetic', kind: 'business', cursor: 'opaque-next-search-page' } })
  const task = { title: 'Follow up with the synthetic prospect', dueDate: '2026-11-03T10:00:00Z',
    remindAt: '2026-11-03T09:30:00Z', assigneeUserId: USER,
    clientReference: { provider: 'deepcrm', teamId: TEAM, objectId: 'company', recordId: 'synthetic' } }
  await runClientsIdentityTool('clients_tasks', context as never, { action: 'create', ...task })
  await runClientsIdentityTool('clients_tasks', context as never, { action: 'create', ...task })
  const first = calls[0]!.action
  const second = calls[1]!.action
  assert.equal(first.operation, 'client_task_create')
  assert.equal(second.operation, 'client_task_create')
  if (first.operation === 'client_task_create' && second.operation === 'client_task_create') {
    assert.deepEqual(first.task, task)
    assert.equal(first.requestId, second.requestId)
  }
  await runClientsIdentityTool('clients_tasks', context as never, { action: 'reschedule', taskId: CONTACT,
    dueDate: '2026-11-05T10:00:00Z', reason: 'Čekám na odpověď' })
  await runClientsIdentityTool('clients_tasks', context as never, { action: 'cancel', taskId: CONTACT })
  assert.deepEqual(calls.at(-1)?.action, { operation: 'client_task_change', taskId: CONTACT,
    change: { action: 'cancel' } })
  await assert.rejects(runClientsIdentityTool('clients_tasks', context as never,
    { action: 'reschedule', taskId: CONTACT }))
})
