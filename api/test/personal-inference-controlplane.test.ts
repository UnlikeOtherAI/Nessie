import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { assertAgentModelSelection, personalInferenceCloudPolicyAllows,
  personalInferenceHostSourceIsCurrent } from '@nessie/team-admin'

const source = { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
  profileId: '00000000-0000-4000-8000-000000000001', accountGeneration: 1, consentRevision: 1 }

test('personal selection validates its binding without deployment discovery or paid fallback', async (t) => {
  let providerCalls = 0
  t.mock.method(globalThis, 'fetch', async () => { providerCalls++; throw new Error('deployment client called') })
  const prisma = { agentLocalInferenceBinding: { findFirst: async () => ({
    modelName: 'chatgpt:gpt-6.1-sol', inferenceSource: source,
  }) } } as unknown as PrismaClient
  const input = { agentId: 'agent', localInferenceBindingId: 'binding', organizationId: 'org',
    actingUserId: 'owner', ownerUserId: 'owner', teamId: 'team', provider: 'executor/chatgpt',
    model: 'chatgpt:gpt-6.1-sol', config: { apiKey: 'test-only', baseUrl: 'https://ledger.example/v1' } }
  assert.deepEqual(await assertAgentModelSelection(prisma, input), { modelSubscriptionId: null, modelTier: null })
  for (const override of [{ localInferenceBindingId: undefined }, { ownerUserId: 'foreign' },
    { model: 'changed' }, { modelSubscriptionId: 'subscription' }]) {
    await assert.rejects(assertAgentModelSelection(prisma, { ...input, ...override }))
  }
  assert.equal(providerCalls, 0)
})

test('personal cloud policy checks actual OpenAI region and exact source pair independently', async () => {
  let regions = ['eu']
  let disabled = false
  const prisma = {
    scopedSetting: { findMany: async () => [{ scope: 'organization', locked: false, value: regions }] },
    inferenceModel: { findMany: async () => [] },
    teamInferenceModelAvailability: { findMany: async () => disabled
      ? [{ provider: 'executor/chatgpt', model: 'chatgpt:gpt-6.1-sol' }] : [] },
  } as unknown as PrismaClient
  const input = { organizationId: 'org', teamId: 'team', modelName: 'chatgpt:gpt-6.1-sol',
    providerModelId: 'gpt-6.1-sol' }
  assert.equal(await personalInferenceCloudPolicyAllows(prisma, input), false)
  regions = ['us']
  assert.equal(await personalInferenceCloudPolicyAllows(prisma, input), true)
  disabled = true
  assert.equal(await personalInferenceCloudPolicyAllows(prisma, input), false)
})


test('fresh inventory cannot reactivate a previous account generation or consent resource', async () => {
  let currentSource = { ...source }
  const prisma = {
    localInferenceHost: { findFirst: async () => ({ inferenceResourceId: 'resource' }) },
    localInferenceResource: { findFirst: async () => ({ inferenceSource: currentSource }) },
  } as unknown as PrismaClient
  const input = { hostId: 'host', organizationId: 'org', ownerUserId: 'owner',
    source: { ...source, kind: 'chatgpt' as const, processing: 'openai_cloud' as const,
      billingSource: 'personal_plan' as const } }
  assert.equal(await personalInferenceHostSourceIsCurrent(prisma, input), true)
  currentSource = { ...source, accountGeneration: 2 }
  assert.equal(await personalInferenceHostSourceIsCurrent(prisma, input), false)
  currentSource = { ...source, consentRevision: 2 }
  assert.equal(await personalInferenceHostSourceIsCurrent(prisma, input), false)
})
