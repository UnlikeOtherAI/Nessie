import assert from 'node:assert/strict'
import test from 'node:test'

import { overlayPrivateBuiltInModelChoice, runLocalInferenceScope } from './private-builtin-choice.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const contextFor = (agent: Partial<RunContext['agent']>, soleReaderUserId: string | null): RunContext => ({
  agent: { id: 'assistant', model: 'shared-model', provider: 'openrouter', ownerUserId: null,
    localInferenceBindingId: null, modelSubscriptionId: null, systemManaged: true, ...agent },
  channel: { id: 'dm', organizationId: 'org-1', owningTeamId: 'team-1' },
  run: { id: 'run-1' },
  soleReaderUserId,
} as unknown as RunContext)

const depsWith = (grant: Record<string, unknown> | null, reads: unknown[] = []) => ({
  prisma: { modelSubscriptionAgentGrant: { findUnique: async (input: unknown) => {
    reads.push(input)
    return grant
  } } },
} as unknown as ExecutionDependencies)

const localGrant = { provider: 'local/ollama', model: 'strata-local:latest', subscriptionId: null,
  localInferenceBindingId: 'binding-a', supplierUserId: 'person-a', version: 'v1' }

test('a built-in run in its reader’s private conversation takes their local binding and their computer', async () => {
  const reads: unknown[] = []
  const context = contextFor({}, 'person-a')
  await overlayPrivateBuiltInModelChoice(depsWith(localGrant, reads), context)
  assert.deepEqual(reads, [{ where: { organizationId_agentId_scopeUserId: {
    organizationId: 'org-1', agentId: 'assistant', scopeUserId: 'person-a' } } }])
  assert.deepEqual([context.agent.provider, context.agent.model, context.agent.localInferenceBindingId],
    ['local/ollama', 'strata-local:latest', 'binding-a'])
  assert.deepEqual(runLocalInferenceScope(context), { ownerUserId: 'person-a', scopeUserId: 'person-a' })
})

test('a built-in run nobody reads alone stays on the shared model and no computer may serve it', async () => {
  const reads: unknown[] = []
  const context = contextFor({}, null)
  await overlayPrivateBuiltInModelChoice(depsWith(localGrant, reads), context)
  assert.equal(reads.length, 0)
  assert.deepEqual([context.agent.provider, context.agent.localInferenceBindingId], ['openrouter', null])
  assert.deepEqual(runLocalInferenceScope(context), { ownerUserId: null, scopeUserId: '' })
})

test('a person-owned agent keeps its own lane and its owner’s computer', async () => {
  const reads: unknown[] = []
  const context = contextFor({ systemManaged: false, ownerUserId: 'owner-1',
    provider: 'local/ollama', localInferenceBindingId: 'own-binding' }, 'someone-else')
  await overlayPrivateBuiltInModelChoice(depsWith(localGrant, reads), context)
  assert.equal(reads.length, 0)
  assert.equal(context.agent.localInferenceBindingId, 'own-binding')
  assert.deepEqual(runLocalInferenceScope(context), { ownerUserId: 'owner-1', scopeUserId: '' })
})
