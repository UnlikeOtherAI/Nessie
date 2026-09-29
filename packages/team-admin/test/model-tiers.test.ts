import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelTier } from '@nessie/schemas'

import {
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
  const decisions = {
    organization: new Set([modelPairKey('anthropic', 'claude-opus')]),
    requestShapes: new Map(),
    team: new Set([modelPairKey('ledger-openai', 'gpt-5-mini')]),
  }
  assert.equal(isModelPairSelectableAtScope(decisions, { model: 'claude-opus', provider: 'anthropic' }), false)
  assert.equal(isModelPairSelectableAtScope(decisions, { model: 'gpt-5-mini', provider: 'ledger-openai' }), false)
  assert.equal(isModelPairSelectableAtScope(decisions, { model: 'gpt-5-nano', provider: 'ledger-openai' }), true)
})

test('a pair Ledger serves only as Anthropic Messages is selectable once the organisation chose that shape', () => {
  const claude = { model: 'claude-sonnet-5', provider: 'anthropic', requestShapes: ['anthropic-messages' as const] }
  const undecided = { organization: new Set<string>(), requestShapes: new Map(), team: new Set<string>() }
  assert.equal(isModelPairSelectableAtScope(undecided, claude), false, 'no shape chosen: offered to nobody')
  const decided = {
    ...undecided,
    requestShapes: new Map([[modelPairKey('anthropic', 'claude-sonnet-5'), 'anthropic-messages' as const]]),
  }
  assert.equal(isModelPairSelectableAtScope(decided, claude), true)
  // A pair served on both shapes needs no decision: Chat Completions is what
  // every pair took before, and a decision for Messages moves it.
  const both = { ...claude, requestShapes: ['chat-completions' as const, 'anthropic-messages' as const] }
  assert.equal(isModelPairSelectableAtScope(undecided, both), true)
})

const settingRows = (rows: Array<{ locked?: boolean; scope: string; value: unknown }>) => ({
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

test('the effective ladder is off when nothing is set or it is switched off', async () => {
  assert.deepEqual(
    await resolveEffectiveModelTiers(settingRows([]) as never, { organizationId: 'org', teamId: null }),
    { enabled: false, tiers: [] },
  )
  assert.deepEqual(
    await resolveEffectiveModelTiers(settingRows([{
      scope: 'organization',
      value: { enabled: false, tiers: [tier(1, 'gpt-5-nano')] },
    }]) as never, { organizationId: 'org', teamId: null }),
    { enabled: false, tiers: [] },
  )
})

test('the effective ladder is the team’s own, sorted by level, and never filtered by availability', async () => {
  const effective = await resolveEffectiveModelTiers(settingRows([
    { scope: 'organization', value: { enabled: true, tiers: [tier(1, 'gpt-5-nano')] } },
    {
      scope: 'team',
      value: { enabled: true, tiers: [tier(3, 'withdrawn-model'), tier(1, 'gpt-5-mini')] },
    },
  ]) as never, { organizationId: 'org', teamId: 'team-1' })
  assert.deepEqual(effective, {
    enabled: true,
    tiers: [tier(1, 'gpt-5-mini'), tier(3, 'withdrawn-model')],
  })
})
