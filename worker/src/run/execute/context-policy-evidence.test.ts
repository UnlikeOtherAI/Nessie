import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { readPolicyRunEvidence } from './context-policy-evidence.js'
import { PolicyExperimentConfig } from './context-policy-contract.js'

const actor = { organizationId: 'org', teamId: 'selected-team', userId: 'viewer' }
const config = PolicyExperimentConfig.parse({ configurationHash: 'a'.repeat(64), measurementMode: 'priced',
  currency: 'USD', billingBasis: 'provider_charge', route: { provider: 'kimi', model: 'k3',
    reasoningEffort: 'high', protocol: 'messages' }, repeats: 3, maxTrials: 13, maxCostRatio: .9, maxTokenRatio: .9 })
const wire = { version: 1, payloadHash: 'a'.repeat(64), payloadBytes: 100, requestId: 'physical-request',
  model: 'k3', reasoningEffort: 'high', protocol: 'messages', messageOrderHash: 'b'.repeat(64),
  toolSchemaHash: 'c'.repeat(64), systemHash: 'd'.repeat(64), cacheHintsHash: 'e'.repeat(64) }
const row = { id: 'ledger-1', runId: 'trial', inferenceInvocationId: 'physical-1', provider: 'kimi', model: 'k3',
  inputTokens: 10, outputTokens: 5, cacheReadTokens: 90, cacheWriteTokens: 20,
  providerCostAmount: .02, providerCostCurrency: 'USD', estimatedCostAmount: .01, estimatedCostCurrency: 'USD',
  metadata: { invocationId: 'physical-1', providerWire: wire, latencyMs: 123 } }
const fixture = (over: Record<string, unknown> = {}, omitted = false, readable = true): PrismaClient => {
  const record = { ...row, ...over }
  let reads = 0
  return {
    run: { findFirstOrThrow: (query: unknown) => {
      assert.ok(JSON.stringify(query).includes('selected-team'), 'selected team predicate must reach the source query')
      return Promise.resolve({ id: 'trial', goalBudgetRootRunId: 'root', delegationRootRunId: null,
        status: 'completed', contextStrategy: 'agent_managed', contextPolicyRevision: 'candidate' })
    }, findFirst: () => Promise.resolve(readable ? { id: 'trial', agentId: 'agent',
      thread: { channelId: 'channel' }, triggerMessage: null, basisScopes: [] } : null) },
    runBasisScope: { findMany: () => Promise.resolve([]) },
    tokenLedgerEvent: { findMany: (query: unknown) => {
      assert.ok(JSON.stringify(query).includes('selected-team'))
      reads += 1
      return Promise.resolve(reads === 1 ? [record] : [{ inferenceInvocationId: 'physical-1' },
        ...(omitted ? [{ inferenceInvocationId: 'retry-2' }] : [])])
    } },
  } as unknown as PrismaClient
}
const receipt = { runId: 'trial', inferenceInvocationIds: ['physical-1'] }

test('policy usage counts fresh/cache-read/cache-write tokens once and uses declared bill basis', async () => {
  const evidence = await readPolicyRunEvidence(fixture(), actor, 'root', receipt, config, 'candidate')
  assert.equal(evidence.totalInputTokens, 120)
  assert.equal(evidence.outputTokens, 5)
  assert.equal(evidence.costCents, 2)
  assert.equal(evidence.latencyMs, 123)
  const tariff = await readPolicyRunEvidence(fixture(), actor, 'root', receipt,
    { ...config, billingBasis: 'customer_tariff' }, 'candidate')
  assert.equal(tariff.costCents, 1)
})

test('policy receipts reject omitted retries, wrong model/effort, absent wire and revoked source access', async () => {
  await assert.rejects(readPolicyRunEvidence(fixture({}, true), actor, 'root', receipt, config), /omitted/)
  await assert.rejects(readPolicyRunEvidence(fixture({ model: 'different' }), actor, 'root', receipt, config), /route/)
  await assert.rejects(readPolicyRunEvidence(fixture({ metadata: { ...row.metadata,
    providerWire: { ...wire, reasoningEffort: 'low' } } }), actor, 'root', receipt, config), /route/)
  await assert.rejects(readPolicyRunEvidence(fixture({ metadata: { latencyMs: 1 } }), actor, 'root', receipt, config))
  await assert.rejects(readPolicyRunEvidence(fixture({}, false, false), actor, 'root', receipt, config), /revoked/)
})

test('a missing provider charge cannot silently become a tariff or unpriced success', async () => {
  await assert.rejects(readPolicyRunEvidence(fixture({ providerCostAmount: null }), actor, 'root', receipt, config), /bill/)
  await assert.rejects(readPolicyRunEvidence(fixture(), actor, 'root', receipt,
    { ...config, currency: null, measurementMode: 'unpriced', billingBasis: 'quota_tokens' }), /Priced route/)
})

test('a frozen auxiliary route admits only its server purpose and still counts its bill', async () => {
  const auxiliary = { provider: 'kimi', model: 'small', reasoningEffort: 'low', protocol: 'messages' as const }
  const frozen = { ...config, auxiliaryRoutes: { utility: auxiliary } }
  const metadata = { ...row.metadata, utilityPurpose: 'utility', providerWire: {
    ...wire, model: auxiliary.model, reasoningEffort: auxiliary.reasoningEffort } }
  const evidence = await readPolicyRunEvidence(fixture({ model: auxiliary.model, metadata }), actor,
    'root', receipt, frozen)
  assert.equal(evidence.costCents, 2)
  await assert.rejects(readPolicyRunEvidence(fixture({ model: auxiliary.model,
    metadata: { ...metadata, utilityPurpose: undefined } }), actor, 'root', receipt, frozen), /route/)
  await assert.rejects(readPolicyRunEvidence(fixture({ model: auxiliary.model,
    metadata: { ...metadata, utilityPurpose: 'reviewer' } }), actor, 'root', receipt, frozen), /route/)
  await assert.rejects(readPolicyRunEvidence(fixture({ model: auxiliary.model,
    metadata: { ...metadata, utilityPurpose: 'invented' } }), actor, 'root', receipt, frozen))
  await assert.rejects(readPolicyRunEvidence(fixture({ model: auxiliary.model,
    metadata: { ...metadata, providerWire: { ...metadata.providerWire, reasoningEffort: 'high' } } }),
  actor, 'root', receipt, frozen), /route/)
})


for (const decision of [
  { provider: 'vercel', model: 'typesafe-ai/jev', reasoningEffort: 'none', protocol: 'jev_evaluate' },
  { provider: 'typesafe', model: 'jev-latest', reasoningEffort: 'none', protocol: 'jev_systemone' },
] as const) test(`finite decisions require the frozen ${decision.protocol} receipt`, async () => {
  const other = decision.protocol === 'jev_evaluate' ? 'jev_systemone' : 'jev_evaluate'
  const metadata = { invocationId: 'physical-1', latencyMs: 20, utilityPurpose: 'decision',
    wireProtocol: decision.protocol, providerInputBodyHash: 'f'.repeat(64), providerInputBodyBytes: 220,
    providerInputModel: decision.model, providerInputReasoningEffort: decision.reasoningEffort,
    providerRequestId: 'native-request' }
  const overrides = { provider: decision.provider, model: decision.model, metadata }
  const frozen = { ...config, auxiliaryRoutes: { decision } }
  await assert.rejects(readPolicyRunEvidence(fixture({ ...overrides,
    metadata: { ...metadata, wireProtocol: other } }), actor, 'root', receipt, frozen), /route/)
  assert.equal((await readPolicyRunEvidence(fixture(overrides), actor, 'root', receipt, frozen)).costCents, 2)
  await assert.rejects(readPolicyRunEvidence(fixture(overrides), actor, 'root', receipt, config), /native auxiliary/)
  await assert.rejects(readPolicyRunEvidence(fixture({ ...overrides,
    metadata: { ...metadata, providerInputModel: 'other' } }), actor, 'root', receipt, frozen), /route/)
  await assert.rejects(readPolicyRunEvidence(fixture({ ...overrides,
    metadata: { ...metadata, providerInputBodyHash: undefined } }), actor, 'root', receipt, frozen))
  await assert.rejects(readPolicyRunEvidence(fixture({ ...overrides,
    metadata: { ...metadata, wireProtocol: 'messages' } }), actor, 'root', receipt, frozen))
})
