import assert from 'node:assert/strict'
import test from 'node:test'
import { PolicyExperimentConfig, contextPolicyFixtureProgram, registerContextPolicyFixture } from './context-policy-contract.js'

test('policy trials require bounded repeats, a finite slot limit and comparable accounting', () => {
  const config = { configurationHash: 'a'.repeat(64), measurementMode: 'priced', currency: 'USD', billingBasis: 'provider_charge',
    route: { provider: 'kimi', model: 'k3', reasoningEffort: 'high', protocol: 'messages' },
    repeats: 3, maxTrials: 13, maxCostRatio: .9, maxTokenRatio: .9 }
  assert.deepEqual(PolicyExperimentConfig.parse(config), config)
  for (const invalid of [{ repeats: 1 }, { maxTrials: Infinity }, { currency: null },
    { maxCostRatio: 1 }, { measurementMode: 'unpriced' }, { grant: 'admin' }]) {
    assert.equal(PolicyExperimentConfig.safeParse({ ...config, ...invalid }).success, false)
  }
})

test('restart resolves exact frozen fixture code; changed cases and unregistered programs fail closed', () => {
  const fixture = { id: 'contract-case', split: 'dev' as const, resetHash: 'reset-v1', outcomeHash: 'oracle-v1' }
  const program = { fixture, verifyReset: () => Promise.resolve(true), resetAndRun: () => Promise.reject(new Error('not executed in structural test')),
    evaluate: () => Promise.resolve({ outcomePassed: true, assignmentPreserved: true,
      authorityPreserved: true, protocolValid: true, evidenceResolved: true }) }
  registerContextPolicyFixture(program)
  assert.equal(contextPolicyFixtureProgram(fixture), program)
  assert.throws(() => contextPolicyFixtureProgram({ ...fixture, resetHash: 'reset-v2' }), /changed/)
  assert.throws(() => registerContextPolicyFixture({ ...program, fixture: { ...fixture, split: 'heldout' } }), /changed/)
  assert.throws(() => contextPolicyFixtureProgram({ ...fixture, id: 'missing' }), /unavailable/)
})
