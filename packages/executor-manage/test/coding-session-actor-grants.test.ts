import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS, SYSTEM_TOOL_DEFINITIONS,
  findProtectedExplicitToolPolicyKeys } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { executorT3ToolOperations } from '@nessie/schemas/t3-session'
import { T3_CATALOG_TOOL_OPERATIONS } from '@nessie/schemas/t3-session/catalog'
import { consumeCodingSessionActorGrant, readCodingSessionActorGrantStatus,
  codingSessionActorGrantKeys } from '../src/coding-session-actor-grants.js'

const agentId = '11111111-1111-4111-8111-111111111111'
const organizationId = '22222222-2222-4222-8222-222222222222'
const actor = { actor: { actorType: 'agent', actorId: agentId }, tenant: { organizationId, teamId: organizationId },
  actionContext: { agentId, requestId: 'fixture' } } as AuthorizedActionContext
const operation = executorT3ToolOperations().find(op => op.method === 'vcs.listRefs')!

test('HTTP shell uses a distinct explicit read grant in both admission and broker lock selection', () => {
  const input = { scope: 'coding_sessions_read', method: 'orchestration.shellSnapshot' } as const
  assert.deepEqual(codingSessionActorGrantKeys(input), ['coding_sessions_read', 't3_session_http_orchestration_shellSnapshot'])
  assert.equal(codingSessionActorGrantKeys({ ...input, scope: 'coding_sessions_execute' }), null)
  assert.equal(codingSessionActorGrantKeys({ ...input, command: 'thread.stop' }), null)
})

test('coding scopes and canonical named operations are registered protected grants, never blanket functions', async () => {
  const keys = ['coding_sessions_read', 'coding_sessions_execute', operation.name,
    't3_session_http_orchestration_shellSnapshot']
  for (const key of keys) {
    assert.ok(SYSTEM_TOOL_DEFINITIONS.find(d => d.id === key)?.requiresExplicitGrant)
    assert.ok(!BUILTIN_TOOL_DEFINITIONS.some(d => d.id === key))
  }
  const protectedKeys = await findProtectedExplicitToolPolicyKeys({} as never,
    Object.fromEntries(keys.map(key => [key, true])))
  assert.deepEqual([...protectedKeys].sort(), keys.sort())
})

test('catalog adapters reuse canonical named grants without creating another grant system', () => {
  for (const entry of T3_CATALOG_TOOL_OPERATIONS) {
    assert.deepEqual(codingSessionActorGrantKeys({ scope: entry.scope, method: entry.method }),
      [entry.scope, entry.grantKey])
    assert.ok(!SYSTEM_TOOL_DEFINITIONS.some(definition => definition.id === entry.name))
  }
})

test('grant consumption locks before reading; status is an unlocked snapshot of the same predicate', async () => {
  const calls: string[] = []
  let policy: Record<string, boolean> = { coding_sessions_read: true, [operation.name]: true }
  let enabled = true
  const tx = {
    $executeRaw: async () => { calls.push('policy-lock'); return 1 },
    $queryRaw: async () => { calls.push('row-lock'); return [] },
    agent: { findUnique: async () => {
      calls.push('agent-read'); return { organizationId, deletedAt: null, toolPolicy: policy }
    } },
    toolRegistryEntry: { findMany: async (q: { where: { toolId: { in: string[] } } }) => {
      calls.push('registry-read'); return enabled ? q.where.toolId.in.map(toolId => ({ toolId })) : []
    } },
  } as unknown as Prisma.TransactionClient
  const input = { scope: 'coding_sessions_read', method: 'vcs.listRefs' } as const
  assert.equal(await consumeCodingSessionActorGrant(tx, actor, input), null)
  assert.deepEqual(calls, ['policy-lock', 'row-lock', 'row-lock', 'agent-read', 'registry-read'])
  calls.length = 0
  assert.equal(await readCodingSessionActorGrantStatus(tx, actor, input), true)
  assert.deepEqual(calls, ['agent-read', 'registry-read'])
  assert.equal(await readCodingSessionActorGrantStatus(tx, actor,
    { ...input, scope: 'coding_sessions_execute' }), false)
  policy = { coding_sessions_execute: true, [operation.name]: true }
  assert.equal(await readCodingSessionActorGrantStatus(tx, actor, input), false, 'execute never supplies read')
  policy = { coding_sessions_read: true }
  assert.equal(await readCodingSessionActorGrantStatus(tx, actor, input), false, 'scope alone supplies no operation')
  policy[operation.name] = true
  enabled = false
  await assert.rejects(consumeCodingSessionActorGrant(tx, actor, input), { code: 'CODING_SESSION_ACTOR_GRANT_REQUIRED' })
})

test('absent or substituted internal provenance cannot reach the persisted grant reader', async () => {
  const tx = new Proxy({}, { get: () => { throw new Error('must not read database') } }) as Prisma.TransactionClient
  const input = { scope: 'coding_sessions_read', method: 'vcs.listRefs' } as const
  for (const candidate of [
    { ...actor, tenant: { organizationId } },
    { ...actor, actionContext: { ...actor.actionContext, agentId: organizationId } },
    { ...actor, actionContext: { ...actor.actionContext, agentCredentialId: organizationId } },
    { ...actor, actor: { actorType: 'user', actorId: organizationId }, actionContext: { requestId: 'human' } },
  ] as AuthorizedActionContext[]) {
    assert.equal(await readCodingSessionActorGrantStatus(tx, candidate, input), false)
    await assert.rejects(consumeCodingSessionActorGrant(tx, candidate, input),
      { code: 'CODING_SESSION_ACTOR_GRANT_REQUIRED' })
  }
  assert.equal(await readCodingSessionActorGrantStatus(tx, actor,
    { ...input, command: 'thread.stop' }), false, 'command must match its original method')
})
