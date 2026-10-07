import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelTier } from '@nessie/schemas'

import {
  LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES,
  LedgerAgentModelCatalogError,
  type LedgerModelServicePrice,
} from '../src/ledger-agent-model-catalog.js'
import {
  createModelTierPriceHold,
  effectiveModelTiersFrom,
  estimateModelTiers,
  modelTierPricesFrom,
  type ModelTierPriceSource,
} from '../src/model-tier-estimates.js'

/**
 * Every level's estimate is worked out from the installation's two numbers
 * and the model's published price, whichever scope chose the model; and
 * every way it cannot be said leaves it null without failing the read.
 * The figures are the plan's worked ones (1,300 credits to the dollar,
 * 10,000 credits).
 */

const tier = (level: number, model: string, label: string | null = null): ModelTier => ({
  label,
  level,
  model,
  provider: 'ledger-openai',
})

const price = (model: string, inputPerMillion: number | null, outputPerMillion: number | null): LedgerModelServicePrice => ({
  cachedInputPerMillion: null,
  inputPerMillion,
  model,
  outputPerMillion,
  provider: 'ledger-openai',
})

const published = [
  price('gpt-5-nano', 0.05, 0.4),
  price('gpt-5-mini', 0.25, 2),
  price('gpt-5', 3, 15),
  price('embed-only', 0.1, null),
]

const BASIS = { creditsPerUsd: 1300, referenceCredits: 10_000 }

const pricesOf = (list: LedgerModelServicePrice[]): ModelTierPriceSource => async () => modelTierPricesFrom(list)

const unreadable: ModelTierPriceSource = async () => {
  throw new LedgerAgentModelCatalogError(
    LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.REQUEST_FAILED,
    'Ledger model catalog could not be reached.',
  )
}

const noPrices: ModelTierPriceSource = async () => assert.fail('no price is read here')

test('an organisation’s or a team’s own levels get estimates from the installation’s two numbers', async () => {
  // A ladder no installation tier names: the estimate follows the model's price, not the installation's levels.
  const own = { enabled: false, tiers: [tier(4, 'gpt-5', 'Careful'), tier(2, 'gpt-5-mini')] }
  assert.deepEqual(await effectiveModelTiersFrom(own, BASIS, pricesOf(published)), {
    enabled: false,
    ladder: [
      { ...tier(2, 'gpt-5-mini'), estimate: { replies: 2_400, tasks: 100 } },
      { ...tier(4, 'gpt-5', 'Careful'), estimate: { replies: 230, tasks: 10 } },
    ],
    referenceCredits: 10_000,
    tiers: [],
  })
})

test('a model with no published price, or only one rate, has no estimate; the rest still do', async () => {
  const effective = await effectiveModelTiersFrom(
    { enabled: true, tiers: [tier(1, 'gpt-5-nano'), tier(2, 'house-model'), tier(3, 'embed-only')] },
    BASIS,
    pricesOf(published),
  )
  assert.deepEqual(effective.ladder.map((entry) => entry.estimate), [{ replies: 12_000, tasks: 540 }, null, null])
  assert.equal(effective.referenceCredits, 10_000)
})

test('no installation value or no conversion: every estimate is null and no price is read', async () => {
  const value = { enabled: true, tiers: [tier(1, 'gpt-5-nano')] }
  for (const basis of [null, { ...BASIS, creditsPerUsd: null }]) {
    const effective = await effectiveModelTiersFrom(value, basis, noPrices)
    assert.deepEqual(effective.ladder, [{ ...tier(1, 'gpt-5-nano'), estimate: null }])
    assert.equal(effective.referenceCredits, null)
  }
  // Nothing to estimate either: no level.
  assert.deepEqual(await effectiveModelTiersFrom(null, BASIS, noPrices),
    { enabled: false, ladder: [], referenceCredits: null, tiers: [] })
})

test('a price list that cannot be read leaves the estimates out and still answers the levels', async () => {
  const effective = await effectiveModelTiersFrom({ enabled: true, tiers: [tier(1, 'gpt-5-nano')] }, BASIS, unreadable)
  assert.deepEqual(effective, {
    enabled: true,
    ladder: [{ ...tier(1, 'gpt-5-nano'), estimate: null }],
    referenceCredits: null,
    tiers: [tier(1, 'gpt-5-nano')],
  })
})

test('any other failure is a defect, not a missing price, and is not swallowed', async () => {
  await assert.rejects(
    estimateModelTiers([tier(1, 'gpt-5-nano')], BASIS, async () => { throw new TypeError('bug') }),
    TypeError,
  )
})

test('the price list is held for a minute at most, and a failed read is not held', async () => {
  let clock = 0
  let reads = 0
  let failNext = false
  const hold = createModelTierPriceHold({ now: () => clock })
  const read = async () => {
    reads += 1
    if (failNext) throw new LedgerAgentModelCatalogError(LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.REQUEST_FAILED, 'down')
    return published
  }

  await hold(read)
  clock = 59_999
  await hold(read)
  assert.equal(reads, 1, 'inside the minute the held list answers')

  clock = 60_000
  failNext = true
  await assert.rejects(hold(read), LedgerAgentModelCatalogError)
  assert.equal(reads, 2, 'the list is asked for again once the minute is up')
  failNext = false
  const prices = await hold(read)
  assert.equal(reads, 3, 'a failure is not held: the next request asks again')
  assert.deepEqual(prices.get('ledger-openai\u0000gpt-5-mini'), { inputPerMillion: 0.25, outputPerMillion: 2 })
})
