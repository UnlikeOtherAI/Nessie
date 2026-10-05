import assert from 'node:assert/strict'
import test from 'node:test'

import { AgentModelOptionSchema } from '../agent-model-catalog.js'
import {
  EffectiveModelTierSchema,
  estimateModelTierYield,
  MODEL_TIER_ESTIMATE_MAX,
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

// The plan's worked figures: 1,300 credits to the dollar (UOA's 1,000 plus a
// 30% markup), stated for 10,000 credits, over four price points a million
// tokens. docs/plans/2026-10-05-agent-setup-modes.md → "Verification".
const atReference = (inputPerMillion: number | null, outputPerMillion: number | null) =>
  estimateModelTierYield({
    creditsPerUsd: 1300,
    price: { inputPerMillion, outputPerMillion },
    referenceCredits: 10_000,
  })

test('the estimate gives the worked figures, rounded down to two significant figures', () => {
  assert.deepEqual(atReference(0.05, 0.4), { replies: 12_000, tasks: 540 })
  assert.deepEqual(atReference(0.25, 2), { replies: 2_400, tasks: 100 })
  assert.deepEqual(atReference(3, 15), { replies: 230, tasks: 10 })
  assert.deepEqual(atReference(15, 75), { replies: 46, tasks: 2 })
})

test('a figure below one is unsaid, and with neither figure there is no estimate', () => {
  const at100 = (inputPerMillion: number, outputPerMillion: number) => estimateModelTierYield({
    creditsPerUsd: 1300, price: { inputPerMillion, outputPerMillion }, referenceCredits: 100,
  })
  // 100 credits buy two replies on a $3/$15 model, and a tenth of a task — which is not a task.
  assert.deepEqual(at100(3, 15), { replies: 2, tasks: null })
  // On the dearest model they buy less than one of either.
  assert.equal(at100(15, 75), null)
})

test('the estimate is null without a conversion, a published rate, or a cost', () => {
  // A free model has no credits per reply to divide by.
  assert.equal(atReference(0, 0), null)
  assert.equal(atReference(null, 2), null)
  assert.equal(atReference(0.25, null), null)
  assert.equal(estimateModelTierYield({ creditsPerUsd: 1300, price: null, referenceCredits: 10_000 }), null)
  assert.equal(estimateModelTierYield({
    creditsPerUsd: null, price: { inputPerMillion: 0.25, outputPerMillion: 2 }, referenceCredits: 10_000,
  }), null)
})

test('an estimate stops at the most the schema carries, so a legal setup can never fail the read', () => {
  // The largest reference amount, the smallest conversion and a very cheap
  // model: the arithmetic alone gives billions of replies.
  const estimate = estimateModelTierYield({
    creditsPerUsd: 1,
    price: { inputPerMillion: 0.01, outputPerMillion: 0.01 },
    referenceCredits: 10_000_000,
  })
  assert.deepEqual(estimate, { replies: MODEL_TIER_ESTIMATE_MAX, tasks: MODEL_TIER_ESTIMATE_MAX })
  assert.equal(
    EffectiveModelTierSchema.safeParse({ ...tier(1, 'gpt-5-nano'), estimate }).success,
    true,
    'what the function returns always parses',
  )
})
