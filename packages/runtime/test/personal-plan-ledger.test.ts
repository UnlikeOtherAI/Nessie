import assert from 'node:assert/strict'
import test from 'node:test'
import { recordInferenceUsage } from '../src/ledger.js'

const source = { kind: 'chatgpt' as const, processing: 'openai_cloud' as const,
  billingSource: 'personal_plan' as const, profileId: '00000000-0000-4000-8000-000000000001',
  accountGeneration: 1, consentRevision: 2 }

test('personal plan metering preserves funding and zero Nessie fee without pricing or paid fallback', async () => {
  let pricingCalls = 0, paidProviderCalls = 0
  let rows: Array<Record<string, unknown>> = []
  const prisma = {
    inferenceProvider: { findFirst: async () => { paidProviderCalls++; throw new Error('paid provider lookup') } },
    modelPricingProfile: { findFirst: async () => { pricingCalls++; throw new Error('wildcard pricing lookup') } },
    tokenLedgerEvent: { createMany: async (input: { data: Array<Record<string, unknown>> }) => {
      rows = input.data; return { count: rows.length }
    } },
  }
  const attribution = { actorId: 'agent', organizationId: 'org', requestId: 'request',
    personalPlan: { bindingId: 'binding', hostId: 'host', ownerUserId: 'owner', inferenceSource: source } }
  const invocation = { invocationId: 'invocation', requestId: 'request', provider: 'executor/chatgpt',
    model: 'gpt-6.1-sol', operationType: 'chat' as const, latencyMs: 40,
    usage: { inputTokens: 1_050_000, outputTokens: 128_000 }, providerReportedCost: { amount: 999, currency: 'USD' },
    metadata: { billingSource: 'personal_plan', nessieInferenceFee: 100 } }
  await recordInferenceUsage(prisma as never, { attribution, invocations: [invocation] })
  assert.equal(pricingCalls, 0); assert.equal(paidProviderCalls, 0)
  assert.equal(rows[0]?.billingSource, 'personal_plan')
  assert.equal(rows[0]?.userId, 'owner')
  for (const key of ['providerId', 'modelId', 'pricingProfileId', 'estimatedCostAmount', 'providerCostAmount']) {
    assert.equal(rows[0]?.[key], null)
  }
  assert.equal((rows[0]?.metadata as Record<string, unknown>).nessieInferenceFee, 0)
  assert.deepEqual((rows[0]?.metadata as Record<string, unknown>).inferenceSource, source)
  await assert.rejects(recordInferenceUsage(prisma as never, {
    attribution: { ...attribution, personalPlan: undefined }, invocations: [invocation],
  }), /billing source is missing/u)
  await assert.rejects(recordInferenceUsage(prisma as never, {
    attribution: { ...attribution, personalPlan: undefined },
    invocations: [{ ...invocation, metadata: undefined }],
  }), /billing source is missing/u)
  await assert.rejects(recordInferenceUsage(prisma as never, {
    attribution: { ...attribution, localDevice: { bindingId: 'physical', hostId: 'physical' } },
    invocations: [invocation],
  }), /cannot share/u)
})
