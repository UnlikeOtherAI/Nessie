import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelTier } from '@nessie/schemas'

import {
  ALL_HOSTING_REGIONS,
  isModelPairSelectableAtScope,
  modelPairKey,
} from '../src/inference-model-availability.js'
import { findUnavailableModelTier, resolveEffectiveModelTiers } from '../src/model-tiers.js'

const tier = (level: number, model: string, provider = 'ledger-openai'): ModelTier => ({
  label: null,
  level,
  model,
  provider,
})

const selectable = [
  { model: 'gpt-5-nano', provider: 'ledger-openai' },
  { model: 'gpt-5-mini', provider: 'ledger-openai' },
]

test('every level on a selectable pair passes', () => {
  assert.equal(findUnavailableModelTier(
    { enabled: true, tiers: [tier(1, 'gpt-5-nano'), tier(2, 'gpt-5-mini')] },
    { previous: null, selectable },
  ), null)
})

test('a level on a pair this scope may not use is refused, naming the level', () => {
  const problem = findUnavailableModelTier(
    { enabled: true, tiers: [tier(1, 'gpt-5-nano'), tier(4, 'claude-opus', 'anthropic')] },
    { previous: null, selectable },
  )
  assert.equal(problem?.code, 'MODEL_TIER_MODEL_UNAVAILABLE')
  assert.equal(problem?.level, 4)
})

test('an unchanged level passes although its pair is no longer selectable', () => {
  const previous = { enabled: true, tiers: [tier(5, 'claude-opus', 'anthropic')] }
  assert.equal(findUnavailableModelTier(
    { enabled: true, tiers: [{ ...tier(5, 'claude-opus', 'anthropic'), label: 'Renamed' }] },
    { previous, selectable },
  ), null)
})

test('moving an unavailable pair to another level is a change, and is refused', () => {
  const previous = { enabled: true, tiers: [tier(5, 'claude-opus', 'anthropic')] }
  assert.equal(findUnavailableModelTier(
    { enabled: true, tiers: [tier(4, 'claude-opus', 'anthropic')] },
    { previous, selectable },
  )?.level, 4)
})

test('a pair is selectable only when neither the organisation nor the team switched it off', () => {
  const disabled = {
    // Every hosting region allowed: this case is about the two exception lists.
    hostingRegions: ALL_HOSTING_REGIONS,
    organization: new Set([modelPairKey('anthropic', 'claude-opus')]),
    team: new Set([modelPairKey('ledger-openai', 'gpt-5-mini')]),
  }
  assert.equal(isModelPairSelectableAtScope(disabled, 'anthropic', 'claude-opus'), false)
  assert.equal(isModelPairSelectableAtScope(disabled, 'ledger-openai', 'gpt-5-mini'), false)
  assert.equal(isModelPairSelectableAtScope(disabled, 'ledger-openai', 'gpt-5-nano'), true)
})

/** No installation row, so these cases read the organisation-and-team walk alone. */
const settingRows = (rows: Array<{ locked?: boolean; scope: string; value: unknown }>) => ({
  installationSetting: { findUnique: async () => null },
  scopedSetting: {
    findMany: async () => rows.map((row, index) => ({
      key: 'inference.modelTiers',
      locked: row.locked ?? false,
      scope: row.scope,
      updatedAt: new Date(1_000 - index),
      value: row.value,
    })),
  },
})

/** No installation, so no conversion: nothing asks for a price. */
const noPrices = async () => assert.fail('no price is read without an installation')

const unestimated = (tiers: ModelTier[]) => tiers.map((entry) => ({ ...entry, estimate: null }))

test('the effective ladder is off when nothing is set, and switched off keeps the ladder for Simple setup', async () => {
  assert.deepEqual(
    await resolveEffectiveModelTiers(settingRows([]) as never, { organizationId: 'org', teamId: null }, noPrices),
    { enabled: false, ladder: [], referenceCredits: null, tiers: [] },
  )
  assert.deepEqual(
    await resolveEffectiveModelTiers(settingRows([{
      scope: 'organization',
      value: { enabled: false, tiers: [tier(1, 'gpt-5-nano')] },
    }]) as never, { organizationId: 'org', teamId: null }, noPrices),
    { enabled: false, ladder: unestimated([tier(1, 'gpt-5-nano')]), referenceCredits: null, tiers: [] },
  )
})

test('the effective ladder is the team’s own, sorted by level, and never filtered by availability', async () => {
  const effective = await resolveEffectiveModelTiers(settingRows([
    { scope: 'organization', value: { enabled: true, tiers: [tier(1, 'gpt-5-nano')] } },
    {
      scope: 'team',
      value: { enabled: true, tiers: [tier(3, 'withdrawn-model'), tier(1, 'gpt-5-mini')] },
    },
  ]) as never, { organizationId: 'org', teamId: 'team-1' }, noPrices)
  assert.deepEqual(effective, {
    enabled: true,
    ladder: unestimated([tier(1, 'gpt-5-mini'), tier(3, 'withdrawn-model')]),
    referenceCredits: null,
    tiers: [tier(1, 'gpt-5-mini'), tier(3, 'withdrawn-model')],
  })
})
