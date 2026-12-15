import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { AgentAccessScope } from '@prisma/client'
import { nessieMcpTools } from '../src/mcp/server.js'
import { mintAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { createSmsApiFixture } from './sms-api-fixture.js'

const scopes: Record<string, AgentAccessScope> = {
  sms_number_settings_set: 'clients_write',
  sms_number_pause: 'clients_write',
  sms_number_release: 'clients_write',
  sms_number_routing_set: 'clients_write',
  sms_number_messaging_set: 'clients_write',
  sms_number_destination_set: 'clients_write',
  sms_number_operation_recover: 'clients_write',
  sms_inbox_access: 'clients_write',
  sms_number_agent_candidates_list: 'clients_read',
  sms_number_agent_set: 'clients_write',
  sms_number_voice_agent_set: 'clients_write',
  sms_number_owner_candidates_list: 'clients_read',
  sms_number_owner_set: 'clients_write',
  sms_number_prepaid_set: 'clients_send',
  sms_number_prepaid_get: 'clients_read',
  sms_number_prepaid_reconcile: 'clients_send',
  phone_call_list: 'clients_read',
  phone_call_history_get: 'clients_read',
  phone_call_usage_get: 'clients_read',
  phone_call_place: 'clients_send',
  phone_call_end: 'clients_write',
  phone_call_transfer: 'clients_send',
}

const toolRoute: Record<string, { name: string; extra?: Record<string, unknown> }> = {
  sms_number_settings_set: { name: 'sms_number_update', extra: { action: 'settings' } },
  sms_number_pause: { name: 'sms_number_update', extra: { action: 'pause' } },
  sms_number_release: { name: 'sms_number_update', extra: { action: 'release' } },
  sms_number_routing_set: { name: 'sms_number_update', extra: { action: 'routing' } },
  sms_number_messaging_set: { name: 'sms_number_update', extra: { action: 'messaging' } },
  sms_number_destination_set: { name: 'sms_number_update', extra: { action: 'destination' } },
  sms_inbox_access: { name: 'sms_number_update', extra: { action: 'inbox_access' } },
  sms_number_agent_candidates_list: { name: 'sms_number_get', extra: { mode: 'agent_candidates' } },
  sms_number_owner_candidates_list: { name: 'sms_number_get', extra: { mode: 'owner_candidates' } },
  sms_number_prepaid_get: { name: 'sms_number_get', extra: { mode: 'prepaid' } },
  sms_number_agent_set: { name: 'sms_number_assignment_set', extra: { action: 'sms_agent' } },
  sms_number_voice_agent_set: { name: 'sms_number_assignment_set', extra: { action: 'voice_agent' } },
  sms_number_owner_set: { name: 'sms_number_assignment_set', extra: { action: 'owner' } },
  sms_number_prepaid_set: { name: 'sms_number_prepaid_write', extra: { action: 'set' } },
  sms_number_prepaid_reconcile: { name: 'sms_number_prepaid_write', extra: { action: 'reconcile' } },
  phone_call_end: { name: 'phone_call_control', extra: { action: 'end' } },
  phone_call_transfer: { name: 'phone_call_control', extra: { action: 'transfer' } },
}

const call = async (origin: string, token: string, name: string, args: Record<string, unknown>) => {
  const mapped = toolRoute[name]
  const actualName = mapped?.name ?? name
  const actualArgs = mapped?.extra ? { ...mapped.extra, ...args } : args
  const response = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream',
      'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: `nessie_clients_${actualName}`, arguments: actualArgs } }),
    signal: AbortSignal.timeout(10_000),
  })
  const body = await response.text()
  assert.equal(response.status, 200, body)
  const data = body.split('\n').find(line => line.startsWith('data: '))
  assert.ok(data, body)
  const result = JSON.parse(data.slice(6)).result
  assert.ok(result, body)
  return JSON.parse(result.content[0].text)
}

async function numberFixture(t: test.TestContext) {
  const runtimeKey = process.env.UOA_SMS_RUNTIME_APP_KEY_NESSIE
  delete process.env.UOA_SMS_RUNTIME_APP_KEY_NESSIE
  t.after(() => { if (runtimeKey !== undefined) process.env.UOA_SMS_RUNTIME_APP_KEY_NESSIE = runtimeKey })
  const f = await createSmsApiFixture()
  const keys: string[] = []
  t.after(async () => {
    await f.prisma.agentAccessCredential.deleteMany({ where: { id: { in: keys } } })
    await f.close()
  })
  await f.prisma.projectMember.createMany({ data: [f.owner.id, f.member.id].map(userId => ({
    projectId: f.project.id, userId,
  })) })
  const mint = async (userId: string, allowed: AgentAccessScope[], teamId = f.team.id) => {
    const grant = await mintAgentAccessCredential(f.prisma, { userId, label: 'SMS and call fixture',
      organizationId: f.organization.id, projectId: f.project.id, teamId, scopes: allowed })
    keys.push(grant.credential.id)
    return grant.token
  }
  const [owner, member, narrow] = await Promise.all([
    mint(f.owner.id, ['clients_read', 'clients_write', 'clients_send']),
    mint(f.member.id, ['clients_read', 'clients_write', 'clients_send']),
    mint(f.owner.id, ['boards_read']),
  ])
  const port = Number(process.env.NESSIE_API_PORT ?? 0)
  const origin = await f.app.listen({ host: '127.0.0.1', port })
  assert.equal((await fetch(`${origin}/api/health`)).status, 200)
  const api = async (path: string) => {
    const response = await fetch(`${origin}${path}`, { headers: { authorization: `Bearer ${f.ownerToken}` } })
    assert.equal(response.status, 200)
    return response.json()
  }
  const numberId = f.number.id
  const directory = async () => (await api(`/api/v1/comms/sms-administration/teams/${f.team.id}`)).data.numbers[0]
  const numberKey = { numberId, revision: 0, idempotencyKey: randomUUID() }
  const agent = { numberId, revision: 0, agentId: f.agents[0]!.id, mode: 'draft' }
  const callId = randomUUID()
  const dial = { to: '+447700900456', idempotencyKey: randomUUID() }
  const settings = { numberId, revision: 0, name: 'Support desk', description: 'Updated over MCP' }
  const cases = {
    sms_number_settings_set: settings,
    sms_number_pause: { numberId, revision: 0, paused: true },
    sms_number_release: numberKey,
    sms_number_routing_set: numberKey,
    sms_number_messaging_set: { ...numberKey, smartEncoding: true, validityPeriod: 3600 },
    sms_number_destination_set: { numberId, revision: 0, enabled: false, country: 'GB' },
    sms_number_operation_recover: { operationId: randomUUID(), action: 'reconcile' },
    sms_inbox_access: { numberId },
    sms_number_agent_candidates_list: { numberId },
    sms_number_agent_set: agent,
    sms_number_voice_agent_set: { numberId, revision: 0, agentId: f.agents[0]!.id, allowed: true },
    sms_number_owner_candidates_list: { numberId },
    sms_number_owner_set: { numberId, revision: 0, ownerSubject: null },
    sms_number_prepaid_set: { ...numberKey, reserveCredits: '20', authorizeAgent: false },
    sms_number_prepaid_get: { numberId },
    sms_number_prepaid_reconcile: { numberId },
    phone_call_list: {},
    phone_call_history_get: { callId },
    phone_call_usage_get: {},
    phone_call_place: { ...dial, numberId },
    phone_call_end: { callId },
    phone_call_transfer: { ...dial, callId },
  }
  const invoke = (name: keyof typeof cases, args: Record<string, unknown> = cases[name], token = owner) =>
    call(origin, token, name, args)
  const siblingToken = async () => {
    const otherTeam = await f.prisma.team.create({ data: { projectId: f.project.id, name: 'Other team' } })
    await f.prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: f.owner.id, role: 'admin' } })
    return mint(f.owner.id, ['clients_write', 'clients_read'], otherTeam.id)
  }
  return { f, origin, narrow, member, api, directory, numberId, numberKey, agent, settings,
    cases, invoke, siblingToken, mint }
}

test('paired number and call tools require their declared scopes and team authority', async t => {
  const { origin, narrow, member, cases, invoke, settings, numberId, siblingToken } = await numberFixture(t)
  // Each request performs live team admission against the same database.
  for (const [name, args] of Object.entries(cases)) {
    const refusal = await call(origin, narrow, name, args)
    assert.equal(refusal.scope, scopes[name], `${name}: ${JSON.stringify(refusal)}`)
  }
  assert.equal(nessieMcpTools().find(tool => tool.name === 'nessie_clients_sms_number_update')?.effectForInput?.({ action: 'release' }), 'delete')
  for (const name of ['sms_number_settings_set', 'sms_number_pause', 'sms_number_release', 'sms_number_routing_set',
    'sms_number_messaging_set', 'sms_number_destination_set', 'sms_number_operation_recover', 'sms_inbox_access'] as const) {
    assert.equal((await invoke(name, cases[name], member)).code, 'SMS_ADMIN_UNAVAILABLE')
  }
  for (const name of ['sms_number_agent_set', 'sms_number_voice_agent_set', 'sms_number_owner_set',
    'sms_number_prepaid_set', 'sms_number_prepaid_reconcile'] as const) {
    assert.equal((await invoke(name, cases[name], member)).code, 'NOT_FOUND')
  }
  const other = await siblingToken()
  assert.equal((await invoke('sms_number_settings_set', settings, other)).code, 'NOT_FOUND')
  assert.equal((await invoke('sms_number_prepaid_get', { numberId }, other)).code, 'NOT_FOUND')

})

test('number allocation revisions, inbox grants and agent changes agree with the browser API', async t => {
  const { f, numberId, api, directory, settings, agent, invoke } = await numberFixture(t)
  assert.deepEqual(await invoke('sms_number_settings_set'), { id: numberId })
  assert.equal((await directory()).name, settings.name)
  assert.equal((await invoke('sms_number_settings_set')).code, 'REVISION_CHANGED')
  assert.equal((await invoke('sms_inbox_access')).code, 'INBOX_GRANT_UNAVAILABLE')
  assert.deepEqual(await invoke('sms_number_settings_set', {
    ...settings, unassign: true, revision: (await directory()).revision,
  }), { id: numberId })
  const unallocated = (await api('/api/v1/comms/sms-administration/directory')).data.numbers.find((row: { id: string }) => row.id === numberId)
  assert.equal(unallocated.teamId, null)
  assert.deepEqual(await invoke('sms_number_settings_set', { ...settings, revision: unallocated.revision }), { id: numberId })
  const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId, endedAt: null } })
  await f.prisma.commsEndpointGrant.delete({ where: { endpointId_userId: {
    endpointId: allocation.endpointId, userId: f.owner.id,
  } } })
  assert.deepEqual(await invoke('sms_inbox_access'), { id: numberId })
  assert.equal((await f.prisma.commsEndpointGrant.findUniqueOrThrow({ where: { endpointId_userId: {
    endpointId: allocation.endpointId, userId: f.owner.id,
  } } })).role, 'manager')
  assert.equal((await api(`/api/v1/comms/endpoints/${allocation.endpointId}`)).data.canManage, true)
  assert.ok((await invoke('sms_number_agent_candidates_list')).agents.some(
    (candidate: { agentId: string }) => candidate.agentId === agent.agentId))
  assert.deepEqual(await invoke('sms_number_agent_set', { ...agent, revision: (await directory()).revision }), { id: numberId })
  assert.equal((await directory()).agentId, agent.agentId)

})

test('number routing and release replay the stored operation without a second provider deletion', async t => {
  const { f, numberId, numberKey, cases, invoke, directory, member, api, siblingToken } = await numberFixture(t)
  const other = await siblingToken()
  const routing = await invoke('sms_number_routing_set', { ...numberKey, revision: (await directory()).revision })
  assert.equal(routing.state, 'succeeded', JSON.stringify(routing))
  assert.equal((await invoke('sms_number_operation_recover', { operationId: routing.operationId, action: 'reconcile' },
    other)).code, 'NOT_FOUND')
  assert.deepEqual(await invoke('sms_number_operation_recover', { operationId: routing.operationId, action: 'resume' }),
    { state: 'succeeded' })
  assert.deepEqual(await invoke('sms_number_pause',
    { ...cases.sms_number_pause, revision: (await directory()).revision }), { id: numberId })
  assert.equal((await directory()).status, 'paused')
  const messaging = await invoke('sms_number_messaging_set', {
    ...cases.sms_number_messaging_set, revision: (await directory()).revision, idempotencyKey: randomUUID(),
  })
  assert.equal(messaging.state, 'succeeded', JSON.stringify(messaging))
  assert.deepEqual(await invoke('sms_number_destination_set',
    { ...cases.sms_number_destination_set, revision: (await directory()).revision }), { id: numberId })
  assert.equal((await directory()).smartEncoding, true)
  assert.equal((await directory()).validityPeriod, 3600)
  assert.ok(!(await directory()).destinations.some((destination: { country: string; enabled: boolean }) =>
    destination.country === 'GB' && destination.enabled))
  assert.equal((await invoke('sms_number_owner_set')).code, 'PERSONAL_OWNER_UNAVAILABLE')
  assert.equal((await invoke('sms_number_owner_candidates_list')).code, 'PERSONAL_OWNER_UNAVAILABLE')
  assert.equal((await invoke('sms_number_prepaid_set')).code, 'PREPAID_UNAVAILABLE')
  assert.deepEqual(await invoke('sms_number_prepaid_get'),
    { incoming: 'unavailable', outgoing: 'unavailable', reservedCredits: null })
  assert.deepEqual(await invoke('sms_number_prepaid_reconcile'), { id: numberId, state: 'checked' })
  assert.equal((await invoke('sms_number_voice_agent_set', {
    numberId, revision: 0, agentId: null, allowed: false,
  })).code, 'REVISION_CHANGED')

  assert.equal((await invoke('phone_call_place')).code, 'VOICE_UNAVAILABLE')
  assert.equal((await invoke('phone_call_place', cases.phone_call_place, member)).code, 'FORBIDDEN')
  assert.equal((await invoke('phone_call_transfer')).code, 'VOICE_CALL_NOT_FOUND')
  assert.equal((await invoke('phone_call_end')).code, 'VOICE_CALL_NOT_FOUND')
  assert.equal((await invoke('phone_call_history_get')).code, 'VOICE_CALL_NOT_FOUND')
  assert.deepEqual(await invoke('phone_call_list'), { calls: [] })
  assert.deepEqual(await invoke('phone_call_usage_get'), await api('/api/v1/comms/voice/telephone/usage'))
  assert.equal((await invoke('phone_call_usage_get', {}, member)).code, 'FORBIDDEN')

  const releaseInput = { ...numberKey, revision: (await directory()).revision, idempotencyKey: randomUUID() }
  const released = await invoke('sms_number_release', releaseInput)
  assert.equal(released.state, 'succeeded', JSON.stringify(released))
  assert.deepEqual(await invoke('sms_number_release', releaseInput), released)
  assert.equal((await invoke('sms_number_release', { ...releaseInput, revision: 0 }, other)).code, 'NOT_FOUND')
  assert.deepEqual(await invoke('sms_number_operation_recover', {
    operationId: released.operationId, action: 'reconcile',
  }), { state: 'succeeded' })
  assert.equal((await invoke('sms_number_operation_recover', {
    operationId: released.operationId, action: 'reconcile',
  }, other)).code, 'NOT_FOUND')
  assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: numberId } })).status, 'released')
  assert.deepEqual((await api(`/api/v1/comms/sms-administration/teams/${f.team.id}`)).data.numbers, [])
  assert.equal(f.transport.requests.filter(request => request.method === 'DELETE'
    && request.path.includes('/IncomingPhoneNumbers/')).length, 1)
})

test('write-only number administration allows revocation and refuses paid inputs', async t => {
  const { f, numberId, numberKey, invoke, directory, mint } = await numberFixture(t)
  const token = await mint(f.owner.id, ['clients_write'])
  const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId, endedAt: null } })
  const acquisition = await f.prisma.smsOperation.findFirstOrThrow({ where: { numberId, kind: 'acquire' } })
  const grant = await f.prisma.smsOperation.create({ data: { organizationId: f.organization.id,
    numberId, kind: 'prepaid', state: 'active', key: randomUUID(),
    input: { allocationId: allocation.id, resourceId: acquisition.id, delegateId: randomUUID(),
      delegateRevision: new Date().toISOString(), grantId: randomUUID() } } })
  const input = { ...numberKey, revision: (await directory()).revision, reserveCredits: null, authorizeAgent: false }
  for (const paid of [{ ...input, reserveCredits: '20' }, { ...input, authorizeAgent: true },
    { ...input, reserveCredits: '20', authorizeAgent: true }]) {
    assert.equal((await invoke('sms_number_prepaid_set', paid, token)).scope, 'clients_send')
  }
  const revoked = await invoke('sms_number_prepaid_set', input, token)
  await f.prisma.queueJob.deleteMany({ where: { idempotencyKey: `sms-prepaid-retire:${grant.id}` } })
  assert.equal(revoked.state, 'active')
  assert.equal((await f.prisma.smsOperation.findUniqueOrThrow({ where: { id: grant.id } })).state, 'retiring')
  assert.deepEqual(await invoke('sms_number_prepaid_set', input, token), revoked)
  assert.equal((await directory()).revision, input.revision + 1)

  const recovery = { operationId: acquisition.id, action: 'reconcile' }
  assert.deepEqual(await invoke('sms_number_operation_recover', recovery, token), { state: 'succeeded' })
  await f.prisma.smsOperation.update({ where: { id: acquisition.id }, data: { state: 'uncertain' } })
  const requests = f.transport.requests.length
  assert.equal((await invoke('sms_number_operation_recover', recovery, token)).scope, 'clients_send')
  assert.equal(f.transport.requests.length, requests)
})
