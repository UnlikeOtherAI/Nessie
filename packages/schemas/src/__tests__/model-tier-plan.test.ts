import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AGENT_MODEL_TIERS,
  BUILT_IN_MODEL_TIER_PLAN,
  findModelTierPlanProblem,
  isHostAllowedForResidency,
  MODEL_RESIDENCIES,
  MODEL_RESIDENCY_SURCHARGE_PERCENT,
  MODEL_TIER_PLAN_ERROR_CODES,
  ModelResidencySchema,
  ModelTierPlanSchema,
  parseModelResidency,
  resolveModelTierAssignment,
  sortModelTierLadder,
  type ModelTierAssignment,
} from '../model-tier-plan.js'
import { quickEffortFor, thinkingEffort, thinkingOptionsFor } from '../agent-thinking.js'
import { effectiveLevelAccess, mayChooseLevel, stricterLevelAccess } from '../model-level-access.js'
import { RunOrganisationModelPinSchema } from '../run-organisation-model.js'
import { WorkerModelSnapshotSchema } from '../generic-workers.js'

const assignment = (tier: ModelTierAssignment['tier'], provider = 'openai'): ModelTierAssignment =>
  ({ effort: 'medium', model: `${provider}-model`, provider, tier })

const ladders = (partial: Partial<Record<'global' | 'us' | 'eu', ModelTierAssignment[]>>) =>
  ({ ladders: { eu: [], global: [], us: [], ...partial } })

test('legacy EU+US run pins and inherited worker snapshots remain readable, but it is not a new place choice', () => {
  const resolution = { deploymentDefault: false, residency: 'eu_us', tierRequested: 'low', tierUsed: 'low' }
  const route = { effort: 'high', model: 'pinned-model', provider: 'mistral' }
  const pin = { ...resolution, ...route, version: 1 }
  assert.deepEqual(RunOrganisationModelPinSchema.parse(pin), pin)
  const snapshot = WorkerModelSnapshotSchema.parse({
    ...route, lane: 'cloud', organisationModel: resolution, version: 1,
  })
  assert.deepEqual(snapshot.organisationModel, resolution)
  assert.equal(snapshot.provider, pin.provider)
  assert.equal(ModelResidencySchema.safeParse('eu_us').success, false)
})

test('there are six tiers, least capable first', () => {
  assert.deepEqual([...AGENT_MODEL_TIERS], ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
})

test('there are three alternative places, Anywhere first; a region costs the providers\' surcharge', () => {
  assert.deepEqual([...MODEL_RESIDENCIES], ['global', 'us', 'eu'])
  assert.equal(MODEL_RESIDENCY_SURCHARGE_PERCENT.global, 0)
  assert.ok(MODEL_RESIDENCY_SURCHARGE_PERCENT.us > 0)
  assert.equal(MODEL_RESIDENCY_SURCHARGE_PERCENT.us, MODEL_RESIDENCY_SURCHARGE_PERCENT.eu)
  // The removed "Europe and United States" is "chosen nothing", never a place.
  assert.equal(parseModelResidency('eu_us'), null)
  assert.equal(parseModelResidency('eu'), 'eu')
})

test('a region admits only a service that promises to process every request there', () => {
  assert.equal(isHostAllowedForResidency('eu', 'openai-eu'), true)
  assert.equal(isHostAllowedForResidency('eu', 'bedrock-eu'), true)
  assert.equal(isHostAllowedForResidency('us', 'openai-us'), true)
  assert.equal(isHostAllowedForResidency('us', 'anthropic-us'), true)
  // A vendor's ordinary service makes no promise, wherever its company is.
  assert.equal(isHostAllowedForResidency('us', 'openai'), false)
  assert.equal(isHostAllowedForResidency('us', 'anthropic'), false)
  assert.equal(isHostAllowedForResidency('eu', 'mistral'), false)
  // The other region's lock is not this one.
  assert.equal(isHostAllowedForResidency('us', 'openai-eu'), false)
  assert.equal(isHostAllowedForResidency('eu', 'anthropic-us'), false)
  // Anywhere admits every service, unknown ones included.
  assert.equal(isHostAllowedForResidency('global', 'azure'), true)
  assert.equal(isHostAllowedForResidency('global', 'openai-eu'), true)
  assert.equal(isHostAllowedForResidency('global', null), true)
})

test('the built-in plan is valid and has no ladder anywhere', () => {
  assert.equal(ModelTierPlanSchema.safeParse(BUILT_IN_MODEL_TIER_PLAN).success, true)
  assert.equal(findModelTierPlanProblem(BUILT_IN_MODEL_TIER_PLAN), null)
  for (const residency of MODEL_RESIDENCIES) assert.deepEqual(BUILT_IN_MODEL_TIER_PLAN.ladders[residency], [])
})

test('a plan refuses a tier assigned twice, a host outside its place and Deep not above Standard', () => {
  const twice = findModelTierPlanProblem(ladders({ eu: [assignment('low', 'openai-eu'), assignment('low', 'openai-eu')] }))
  assert.equal(twice?.code, MODEL_TIER_PLAN_ERROR_CODES.DUPLICATE_TIER)
  assert.equal(twice?.residency, 'eu')
  assert.equal(twice?.tier, 'low')

  const outside = findModelTierPlanProblem(ladders({ us: [assignment('high', 'openai')] }))
  assert.equal(outside?.code, MODEL_TIER_PLAN_ERROR_CODES.HOST_OUTSIDE_RESIDENCY)
  assert.equal(outside?.residency, 'us')
  assert.equal(outside?.tier, 'high')

  const flatDeep = findModelTierPlanProblem(ladders({ global: [{ ...assignment('max'), deepEffort: 'medium' }] }))
  assert.equal(flatDeep?.code, MODEL_TIER_PLAN_ERROR_CODES.DEEP_NOT_ABOVE_STANDARD)
  const lowerDeep = findModelTierPlanProblem(ladders({ global: [{ ...assignment('max'), deepEffort: 'low' }] }))
  assert.equal(lowerDeep?.code, MODEL_TIER_PLAN_ERROR_CODES.DEEP_NOT_ABOVE_STANDARD)

  // One model may serve several tiers at different efforts, and Deep may sit above Standard.
  assert.equal(findModelTierPlanProblem(ladders({
    eu: [assignment('high', 'bedrock-eu'), { ...assignment('max', 'bedrock-eu'), effort: 'high', deepEffort: 'max' }],
  })), null)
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

test('Thinking is relative to the level: Quick one step below, never off; Deep only where set', () => {
  assert.equal(quickEffortFor('high'), 'medium')
  assert.equal(quickEffortFor('medium'), 'low')
  assert.equal(quickEffortFor('low'), null)
  assert.equal(quickEffortFor('none'), null)
  assert.deepEqual(thinkingOptionsFor({ effort: 'high', deepEffort: 'xhigh' }), ['quick', 'standard', 'deep'])
  assert.deepEqual(thinkingOptionsFor({ effort: 'low' }), ['standard'])
  assert.equal(thinkingEffort({ effort: 'high', deepEffort: 'max' }, 'deep'), 'max')
  assert.equal(thinkingEffort({ effort: 'high', deepEffort: 'max' }, 'quick'), 'medium')
  assert.equal(thinkingEffort({ effort: 'high', deepEffort: 'max' }, null), 'high')
  // A choice the level no longer offers runs at Standard rather than failing.
  assert.equal(thinkingEffort({ effort: 'high' }, 'deep'), 'high')
  assert.equal(thinkingEffort({ effort: 'low' }, 'quick'), 'low')
})

test('level access: the stricter of organisation and team, unless the organisation requires its own', () => {
  assert.equal(stricterLevelAccess('everyone', 'admins'), 'admins')
  assert.equal(stricterLevelAccess('no_one', 'admins'), 'no_one')
  const organisation = { ultra: 'admins' as const }
  const team = { ultra: 'everyone' as const, max: 'no_one' as const }
  const off = effectiveLevelAccess({ organisation, team, required: false })
  assert.equal(off.ultra, 'admins')
  assert.equal(off.max, 'no_one')
  assert.equal(off.low, 'everyone')
  const on = effectiveLevelAccess({ organisation, team, required: true })
  assert.equal(on.max, 'everyone')
  assert.equal(on.ultra, 'admins')
  assert.equal(mayChooseLevel('admins', false), false)
  assert.equal(mayChooseLevel('admins', true), true)
  assert.equal(mayChooseLevel('no_one', true), false)
})
