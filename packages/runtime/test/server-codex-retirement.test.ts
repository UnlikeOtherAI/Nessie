import assert from 'node:assert/strict'
import test from 'node:test'
import { createCodexConnector } from '../src/inference/connectors/codex.js'
import { createConnectorRegistry } from '../src/inference/connectors/registry.js'
import { createResponsesConnector } from '../src/inference/connectors/responses-connector.js'

test('legacy server connector refuses before even reading a credential, including direct shared factory calls', () => {
  const config = { provider: 'codex-subscription' as const,
    get apiKey(): string { throw new Error('credential must not be read') } }
  const expected = { code: 'MODEL_SUBSCRIPTION_PROVIDER_RETIRED' }
  assert.throws(() => createCodexConnector(config), expected)
  const registry = createConnectorRegistry()
  assert.ok(!registry.listRegistered().includes('codex-subscription'))
  assert.throws(() => registry.getConfigured(config), expected)
  assert.throws(() => createResponsesConnector(config, {
    provider: 'codex-subscription', baseUrl: 'https://unreachable.invalid', defaultModel: 'legacy',
    displayName: 'legacy', nonStrictTools: false, reasoningSummary: true,
  }), expected)
  assert.ok(registry.listRegistered().includes('grok-subscription'))
})
