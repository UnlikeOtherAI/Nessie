import assert from 'node:assert/strict'
import test from 'node:test'

import type { InvocationRecord } from '@nessie/runtime'
import {
  DEFAULT_CACHE_READ_WEIGHT,
  meterSpend,
  shouldWindDown,
  type BudgetLimits,
} from './loop-budget.js'

const invocation = (usage: InvocationRecord['usage']): InvocationRecord =>
  ({ usage } as InvocationRecord)

const budget = (over: Partial<BudgetLimits> = {}): BudgetLimits => ({
  maxCostCents: 1_000,
  maxIterations: 100,
  maxTokens: 100_000,
  maxToolCalls: 100,
  maxWallclockMs: 100_000,
  ...over,
})

const usage = (over: Partial<Parameters<typeof shouldWindDown>[1]> = {}) => ({
  elapsedMs: 0,
  iterations: 0,
  toolCallsUsed: 0,
  totalCostCents: 0,
  effectiveTokensUsed: 0,
  ...over,
})

test('effort suggestion fires at 80% of a fractional target', () => {
  const caps = budget({ maxTokens: 100_000 })
  assert.equal(shouldWindDown(caps, usage({ effectiveTokensUsed: 79_000 })), false)
  assert.equal(shouldWindDown(caps, usage({ effectiveTokensUsed: 80_000 })), true)
})

test('countable targets send an early effort suggestion', () => {
  const caps = budget({ maxIterations: 10 })
  assert.equal(shouldWindDown(caps, usage({ iterations: 7 })), false)
  assert.equal(shouldWindDown(caps, usage({ iterations: 8 })), true)
})

test('absent spend caps never trigger wind-down on tokens or cost', () => {
  const noSpendCaps = budget({ maxCostCents: undefined, maxTokens: undefined })
  assert.equal(
    shouldWindDown(noSpendCaps, usage({ totalCostCents: 10_000, effectiveTokensUsed: 10_000_000 })),
    false,
  )
})

test('cache reads are metered at the run weight, not at full input price', () => {
  const invocations = [
    invocation({ cacheReadTokens: 0, inputTokens: 8_189, outputTokens: 200, totalTokens: 8_389 }),
    invocation({
      cacheReadTokens: 8_320,
      inputTokens: 154,
      outputTokens: 300,
      totalTokens: 8_774,
    }),
  ]

  const tenth = meterSpend(invocations, 0.1)
  assert.equal(tenth.totalTokensUsed, 17_163)
  assert.equal(tenth.cacheReadTokens, 8_320)
  // 8189 + 154 + 200 + 300 + round(0.1 * 8320)
  assert.equal(tenth.effectiveTokensUsed, 9_675)

  // A weight of 1 is the old flat behaviour: effective == raw.
  assert.equal(meterSpend(invocations, 1).effectiveTokensUsed, 17_163)
})

test('usage without a granular split degrades to the provider total', () => {
  const spend = meterSpend([invocation({ totalTokens: 4_242 })], 0.1)
  assert.equal(spend.effectiveTokensUsed, 4_242)
  assert.equal(spend.totalTokensUsed, 4_242)
  assert.equal(spend.cacheReadTokens, 0)
})

test('cache writes count once and inclusive Responses input is split first', () => {
  const spend = meterSpend([invocation({ inputTokens: 600, cacheReadTokens: 400,
    cacheWriteTokens: 50, outputTokens: 100, totalTokens: 1_150 })], 0.25)
  assert.equal(spend.effectiveTokensUsed, 850)
  assert.equal(spend.totalTokensUsed, 1_150)
})

test('only USD provider-reported cost is summed into the cost dimension', () => {
  const usd = { providerReportedCost: { amount: 0.5, currency: 'usd' }, usage: {} }
  const eur = { providerReportedCost: { amount: 9, currency: 'EUR' }, usage: {} }
  const spend = meterSpend(
    [usd, eur] as unknown as InvocationRecord[],
    DEFAULT_CACHE_READ_WEIGHT,
  )
  assert.equal(spend.totalCostCents, 50)
})

test('omitted execution caps neither wind down nor stop large recorded work', () => {
  const uncapped = {}
  const usage = { elapsedMs: 100_000_000, iterations: 10001, toolCallsUsed: 100001,
    effectiveTokensUsed: 9_000_000, totalCostCents: 100000 }
  assert.equal(shouldWindDown(uncapped, usage), false)
})
