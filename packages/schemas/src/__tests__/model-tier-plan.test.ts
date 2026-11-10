import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AGENT_MODEL_TIERS,
  BUILT_IN_MODEL_TIER_PLAN,
  findModelTierPlanProblem,
  isHostAllowedForResidency,
  isModelResidencyWithin,
  MODEL_RESIDENCIES,
  MODEL_TIER_PLAN_ERROR_CODES,
  ModelTierPlanSchema,
  narrowerModelResidency,
  residencyForHostingRegions,
  resolveModelTierAssignment,
  sortModelTierLadder,
  type ModelTierAssignment,
} from '../model-tier-plan.js'

const assignment = (tier: ModelTierAssignment['tier'], provider = 'mistral'): ModelTierAssignment =>
  ({ effort: 'medium', model: `${provider}-model`, provider, tier })

test('there are six tiers, least capable first', () => {
  assert.deepEqual([...AGENT_MODEL_TIERS], ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
})

test('each residency contains the one before it', () => {
  assert.deepEqual([...MODEL_RESIDENCIES], ['eu', 'eu_us', 'global'])
  assert.equal(isModelResidencyWithin('eu', 'eu_us'), true)
  assert.equal(isModelResidencyWithin('eu_us', 'eu_us'), true)
  assert.equal(isModelResidencyWithin('global', 'eu_us'), false)
  assert.equal(narrowerModelResidency('global', 'eu'), 'eu')
  assert.equal(narrowerModelResidency('eu_us', 'global'), 'eu_us')
})

test('a narrower residency admits only a host Nessie can place inside it', () => {
  assert.equal(isHostAllowedForResidency('eu', 'mistral'), true)
  assert.equal(isHostAllowedForResidency('eu', 'openai'), false)
  assert.equal(isHostAllowedForResidency('eu', 'deepseek'), false)
  assert.equal(isHostAllowedForResidency('eu_us', 'mistral'), true)
  assert.equal(isHostAllowedForResidency('eu_us', 'openai'), true)
  assert.equal(isHostAllowedForResidency('eu_us', 'deepseek'), false)
  // A host with no known region is refused where a promise is made, and admitted only anywhere.
  assert.equal(isHostAllowedForResidency('eu', 'azure'), false)
  assert.equal(isHostAllowedForResidency('eu_us', 'azure'), false)
  assert.equal(isHostAllowedForResidency('global', 'azure'), true)
  assert.equal(isHostAllowedForResidency('global', 'deepseek'), true)
  assert.equal(isHostAllowedForResidency('global', null), true)
})

test('a list of allowed regions becomes the narrowest residency that still admits them all', () => {
  assert.equal(residencyForHostingRegions(['eu']), 'eu')
  assert.equal(residencyForHostingRegions([]), 'eu')
  assert.equal(residencyForHostingRegions(['eu', 'us']), 'eu_us')
  assert.equal(residencyForHostingRegions(['us']), 'eu_us')
  assert.equal(residencyForHostingRegions(['eu', 'us', 'cn']), 'global')
  assert.equal(residencyForHostingRegions(['cn']), 'global')
})

test('the built-in plan is valid and keeps Europe on a European host', () => {
  assert.equal(ModelTierPlanSchema.safeParse(BUILT_IN_MODEL_TIER_PLAN).success, true)
  assert.equal(findModelTierPlanProblem(BUILT_IN_MODEL_TIER_PLAN), null)
  assert.deepEqual(BUILT_IN_MODEL_TIER_PLAN.ladders.eu.map((entry) => entry.tier), [...AGENT_MODEL_TIERS])
  assert.equal(BUILT_IN_MODEL_TIER_PLAN.ladders.eu.every((entry) => entry.provider === 'mistral'), true)
  // Anywhere runs on the deployment's configured model until the operator says otherwise.
  assert.deepEqual(BUILT_IN_MODEL_TIER_PLAN.ladders.global, [])
})

test('a plan refuses a tier assigned twice and a host outside its residency', () => {
  const twice = findModelTierPlanProblem({
    ladders: { eu: [assignment('low'), assignment('low')], eu_us: [], global: [] },
  })
  assert.equal(twice?.code, MODEL_TIER_PLAN_ERROR_CODES.DUPLICATE_TIER)
  assert.equal(twice?.residency, 'eu')
  assert.equal(twice?.tier, 'low')

  const outside = findModelTierPlanProblem({
    ladders: { eu: [], eu_us: [assignment('high', 'deepseek')], global: [assignment('high', 'deepseek')] },
  })
  assert.equal(outside?.code, MODEL_TIER_PLAN_ERROR_CODES.HOST_OUTSIDE_RESIDENCY)
  assert.equal(outside?.residency, 'eu_us')
  assert.equal(outside?.tier, 'high')

  // One model may serve several tiers at different efforts.
  assert.equal(findModelTierPlanProblem({
    ladders: { eu: [assignment('high'), { ...assignment('max'), effort: 'high' }], eu_us: [], global: [] },
  }), null)
})

test('a tier resolves to itself, else the nearest assigned tier below, else the lowest above', () => {
  const ladder = [assignment('max'), assignment('medium'), assignment('high')]
  assert.deepEqual(sortModelTierLadder(ladder).map((entry) => entry.tier), ['medium', 'high', 'max'])
  assert.equal(resolveModelTierAssignment(ladder, 'high')?.tier, 'high')
  assert.equal(resolveModelTierAssignment(ladder, 'xhigh')?.tier, 'high')
  assert.equal(resolveModelTierAssignment(ladder, 'ultra')?.tier, 'max')
  assert.equal(resolveModelTierAssignment(ladder, 'low')?.tier, 'medium')
  assert.equal(resolveModelTierAssignment([], 'medium'), null)
})
