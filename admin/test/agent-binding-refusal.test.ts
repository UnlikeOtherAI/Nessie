import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { agentBindingRefusalKey } from '../src/facades/agents/binding-refusal'

test('known channel binding refusals have localized actionable keys', () => {
  for (const [code, key] of Object.entries({
    AGENT_VISIBILITY_PRIVATE: 'overhaul.agentBindingPrivate',
    AGENT_BINDING_CROSS_TEAM: 'overhaul.agentBindingDifferentTeam',
    AGENT_BINDING_READ_ONLY_CHANNEL: 'overhaul.agentBindingReadOnly',
  })) {
    assert.equal(agentBindingRefusalKey(new ApiClientError('Server message', code, 403)), key)
    assert.equal(agentBindingRefusalKey(new ApiClientError('Server message', code, 500)), undefined)
  }
})

test('unknown failures and private not-found responses keep the generic form fallback', () => {
  assert.equal(agentBindingRefusalKey(new Error('Private agents cannot be added to channels.')), undefined)
  assert.equal(agentBindingRefusalKey(new ApiClientError('Missing', 'AGENT_NOT_FOUND', 404)), undefined)
  assert.equal(agentBindingRefusalKey(new ApiClientError('Denied', 'POLICY_DENIED', 403)), undefined)
  assert.equal(agentBindingRefusalKey(new ApiClientError('Unknown', 'toString', 403)), undefined)
  assert.equal(agentBindingRefusalKey(new ApiClientError('Uncoded', undefined, 403)), undefined)
})
