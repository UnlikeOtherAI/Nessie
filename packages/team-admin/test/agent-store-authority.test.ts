import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { AuthorizedActionContextSchema } from '@nessie/schemas'

import {
  AGENT_STORE_AGENT_NOT_FOUND,
  AgentStoreError,
  publishAudiencesFor,
  resolveAgentPublishability,
  type AgentPublishabilityRow,
} from '../src/index.js'

const ordinary: AgentPublishabilityRow = {
  executionMode: 'inference',
  localInferenceBindingId: null,
  parentAgentId: null,
  provider: 'deepseek',
  systemManaged: false,
}

test('an ordinary inference agent is publishable', () => {
  assert.deepEqual(resolveAgentPublishability(ordinary), { publishable: true })
  assert.deepEqual(resolveAgentPublishability({ ...ordinary, provider: null }), { publishable: true })
})

test('each structural reason an agent cannot be copied is named', () => {
  assert.deepEqual(resolveAgentPublishability({ ...ordinary, systemManaged: true }),
    { publishable: false, reason: 'built_in' })
  assert.deepEqual(resolveAgentPublishability({ ...ordinary, parentAgentId: randomUUID() }),
    { publishable: false, reason: 'helper' })
  assert.deepEqual(resolveAgentPublishability({ ...ordinary, executionMode: 'external_mcp' }),
    { publishable: false, reason: 'external_product' })
  assert.deepEqual(resolveAgentPublishability({ ...ordinary, localInferenceBindingId: randomUUID() }),
    { publishable: false, reason: 'local_model' })
  assert.deepEqual(resolveAgentPublishability({ ...ordinary, provider: 'local/ollama' }),
    { publishable: false, reason: 'local_model' }, 'a local model with its binding gone is still one machine\'s')
})

test('a built-in agent reads as built in whatever else is true of it', () => {
  assert.deepEqual(resolveAgentPublishability({
    executionMode: 'external_mcp', localInferenceBindingId: randomUUID(), parentAgentId: randomUUID(),
    provider: 'local/ollama', systemManaged: true,
  }), { publishable: false, reason: 'built_in' })
})

const actor = (roles: string[]) => AuthorizedActionContextSchema.parse({
  actionContext: { requestId: randomUUID() },
  actor: { actorId: randomUUID(), actorType: 'user', roles },
  tenant: { organizationId: randomUUID(), teamId: randomUUID() },
})

test('Public is offered only to an organisation owner or admin', () => {
  assert.deepEqual(publishAudiencesFor(actor(['member'])), ['team', 'organization'])
  assert.deepEqual(publishAudiencesFor(actor([])), ['team', 'organization'])
  assert.deepEqual(publishAudiencesFor(actor(['admin'])), ['team', 'organization', 'global'])
  assert.deepEqual(publishAudiencesFor(actor(['owner'])), ['team', 'organization', 'global'])
})

test('a refusal carries one status per code, and an unreachable agent is the house 404', () => {
  const missing = new AgentStoreError(AGENT_STORE_AGENT_NOT_FOUND, 'Agent not found')
  assert.equal(missing.code, 'AGENT_NOT_FOUND')
  assert.equal(missing.statusCode, 404)
  assert.equal(new AgentStoreError('AGENT_STORE_LISTING_NOT_FOUND', 'x').statusCode, 404)
  const refused = new AgentStoreError('AGENT_STORE_NOT_PUBLISHABLE', 'x', { reason: 'helper' })
  assert.equal(refused.statusCode, 403)
  assert.deepEqual(refused.details, { reason: 'helper' })
  assert.equal(refused.name, 'AgentStoreError')
  assert.ok(refused instanceof Error)
  assert.equal(new AgentStoreError('AGENT_STORE_VERSION_OPEN', 'x').statusCode, 409)
})
