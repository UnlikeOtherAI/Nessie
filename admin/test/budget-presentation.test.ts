import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUDGET_MODE_LABEL,
  BUDGET_MODE_OPTIONS,
  budgetScopeTitle,
  budgetStanding,
  describeBudgetRule,
  describeBudgetSpend,
} from '../src/components/features/usage/budget-presentation.js'
import type { BudgetStatus } from '../src/facades/usage/types.js'

// Plan §8.6 and the build brief's decision: the stored modes keep their names,
// a person reads Inherit · Warn · Stop automations · Switch to a cheaper model
// · Unlimited, and a budget row is a sentence rather than `team · enforce ·
// monthly`. Every dollar figure is an estimate (§10.12).

const budget = (over: Partial<BudgetStatus> = {}): BudgetStatus => ({
  blockHumansWhenOver: false,
  costLimitUsd: 100,
  costTrackingActive: true,
  degradeModel: null,
  degradeProvider: null,
  level: 'ok',
  mode: 'warn',
  percentUsed: 40,
  period: 'monthly',
  scopeId: 'team-1',
  scopeName: 'Design',
  scopeType: 'team',
  spentTokens: 120_000,
  spentUsd: 40,
  storageLimitBytes: null,
  storageUsedBytes: '0',
  tokenLimit: null,
  warnThresholdPercent: 80,
  ...over,
})

test('the five modes read as what they do, in the decided order', () => {
  assert.deepEqual(
    BUDGET_MODE_OPTIONS.map((option) => [option.value, option.label]),
    [
      ['off', 'Inherit'],
      ['warn', 'Warn'],
      ['enforce', 'Stop automations'],
      ['degrade', 'Switch to a cheaper model'],
      ['unlimited', 'Unlimited'],
    ],
  )
  for (const option of BUDGET_MODE_OPTIONS) {
    assert.ok(option.description && option.description.length > 20, option.value)
    assert.equal(BUDGET_MODE_LABEL[option.value], option.label)
  }
})

test('a budget is a sentence, and its money is an estimate', () => {
  assert.equal(
    describeBudgetRule(budget()),
    'Capped at an estimated $100.00 a month; warns the owners at 80%.',
  )
  assert.equal(
    describeBudgetRule(budget({ mode: 'enforce', tokenLimit: 1_000_000, blockHumansWhenOver: true })),
    'Over an estimated $100.00 or 1,000,000 tokens a month, automations and people’s requests stop; warns the owners at 80%.',
  )
  assert.equal(
    describeBudgetRule(budget({ mode: 'degrade', degradeModel: 'gpt-5-mini', period: 'weekly' })),
    'Over an estimated $100.00 a week, work switches to gpt-5-mini; warns the owners at 80%.',
  )
  assert.equal(describeBudgetRule(budget({ mode: 'off' })), 'Inherits the budget above it.')
  assert.equal(describeBudgetRule(budget({ mode: 'unlimited' })), 'No cap, and the budgets above it do not apply.')
  assert.equal(
    describeBudgetRule(budget({ costLimitUsd: null })),
    'Has no cap yet, so it never warns or stops anything.',
  )
  assert.equal(describeBudgetSpend(budget()), '120,000 tokens and an estimated $40.00 this month.')
})

test('a budget says how far through its cap it is, and names a scope that is gone', () => {
  assert.deepEqual(budgetStanding(budget()), { label: '40% used', tone: 'success' })
  assert.deepEqual(budgetStanding(budget({ level: 'warn', percentUsed: 85 })), { label: '85% used', tone: 'warning' })
  assert.deepEqual(budgetStanding(budget({ level: 'over', percentUsed: 120 })), { label: 'Over its cap', tone: 'danger' })
  assert.deepEqual(budgetStanding(budget({ mode: 'off' })), { label: 'Inherits', tone: 'muted' })
  assert.equal(budgetScopeTitle(budget({ scopeName: null })), 'A removed team')
  assert.equal(budgetScopeTitle(budget({ scopeName: null, scopeType: 'organization' })), 'The organisation')
})
