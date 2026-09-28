import assert from 'node:assert/strict'
import test from 'node:test'

import { AgentModelOptionSchema } from '../agent-model-catalog.js'
import {
  findModelTiersStructureProblem,
  MODEL_TIERS_ERROR_CODES,
  ModelTierChoiceSchema,
  ModelTiersValueSchema,
  sortModelTiers,
  WriteModelTiersSettingsBodySchema,
  type ModelTier,
} from '../model-tiers.js'

const tier = (level: number, model: string, provider = 'ledger-openai'): ModelTier => ({
  label: null,
  level,
  model,
  provider,
})

test('a ladder with distinct levels and models has no problem', () => {
  assert.equal(findModelTiersStructureProblem({
    enabled: true,
    tiers: [tier(1, 'gpt-5-nano'), tier(3, 'gpt-5-mini'), tier(5, 'claude-opus', 'anthropic')],
  }), null)
})

test('a level set twice is refused with its own code and the level', () => {
  const problem = findModelTiersStructureProblem({
    enabled: true,
    tiers: [tier(2, 'gpt-5-nano'), tier(2, 'gpt-5-mini')],
  })
  assert.equal(problem?.code, MODEL_TIERS_ERROR_CODES.DUPLICATE_LEVEL)
  assert.equal(problem?.level, 2)
})

test('one model on two levels is refused, and the same model name at another provider is not', () => {
  const problem = findModelTiersStructureProblem({
    enabled: false,
    tiers: [tier(1, 'gpt-5-nano'), tier(4, 'gpt-5-nano')],
  })
  assert.equal(problem?.code, MODEL_TIERS_ERROR_CODES.DUPLICATE_MODEL)
  assert.equal(problem?.level, 4)

  assert.equal(findModelTiersStructureProblem({
    enabled: true,
    tiers: [tier(1, 'shared-name'), tier(2, 'shared-name', 'other-provider')],
  }), null)
})

test('switched on with no level is refused; switched off with none is a real answer', () => {
  assert.equal(
    findModelTiersStructureProblem({ enabled: true, tiers: [] })?.code,
    MODEL_TIERS_ERROR_CODES.EMPTY,
  )
  assert.equal(findModelTiersStructureProblem({ enabled: false, tiers: [] }), null)
})

test('the stored value bounds each field and the number of levels', () => {
  assert.equal(ModelTiersValueSchema.safeParse({ enabled: true, tiers: [tier(6, 'm')] }).success, false)
  assert.equal(ModelTiersValueSchema.safeParse({ enabled: true, tiers: [tier(0, 'm')] }).success, false)
  assert.equal(ModelTiersValueSchema.safeParse({
    enabled: true,
    tiers: [{ ...tier(1, 'm'), label: '   ' }],
  }).success, false)
  assert.equal(ModelTiersValueSchema.safeParse({
    enabled: true,
    tiers: [1, 2, 3, 4, 5, 5].map((level) => tier(level, `m${level}`)),
  }).success, false)
  const trimmed = ModelTiersValueSchema.parse({
    enabled: true,
    tiers: [{ ...tier(1, 'm'), label: '  Quick  ' }],
  })
  assert.equal(trimmed.tiers[0]?.label, 'Quick')
})

test('a write names a nullable value, so clearing a level is explicit', () => {
  assert.equal(WriteModelTiersSettingsBodySchema.safeParse({ scope: 'team', value: null }).success, true)
  assert.equal(WriteModelTiersSettingsBodySchema.safeParse({ scope: 'organization' }).success, false)
  assert.equal(WriteModelTiersSettingsBodySchema.safeParse({
    scope: 'team', teamId: 'team-1', value: null,
  }).success, false)
})

test('a choice is exactly a model option’s Ledger fields', () => {
  const option = AgentModelOptionSchema.parse({
    description: 'Fast',
    displayName: 'GPT-5 mini',
    model: 'gpt-5-mini',
    provider: 'ledger-openai',
    providerDisplayName: 'OpenAI',
    source: 'ledger',
  })
  assert.deepEqual(ModelTierChoiceSchema.parse(option), {
    description: 'Fast',
    displayName: 'GPT-5 mini',
    model: 'gpt-5-mini',
    provider: 'ledger-openai',
    providerDisplayName: 'OpenAI',
  })
})

test('tiers sort by level without touching the input', () => {
  const input = [tier(4, 'b'), tier(1, 'a')]
  assert.deepEqual(sortModelTiers(input).map((entry) => entry.level), [1, 4])
  assert.deepEqual(input.map((entry) => entry.level), [4, 1])
})
