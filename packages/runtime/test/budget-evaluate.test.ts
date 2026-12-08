import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import {
  budgetScopeCandidates,
  observeBudget,
  type BudgetMode,
} from '../src/budget.js'

// A Prisma Decimal is a `{ toNumber(): number }` at runtime; the budget module
// normalizes it. Mirror that so cost comparisons are exercised correctly.
const dec = (value: number): { toNumber(): number } => ({ toNumber: () => value })

type MockBudget = {
  organizationId: string
  scopeType: 'organization' | 'project' | 'team'
  scopeId: string
  costLimitUsd: number | null
  tokenLimit: number | null
  mode: BudgetMode
  period: 'weekly' | 'monthly' | 'yearly'
  warnThresholdPercent: number
  blockHumansWhenOver: boolean
  degradeModel: string | null
  degradeProvider: string | null
}

const budget = (over: Partial<MockBudget> = {}): MockBudget => ({
  organizationId: 'org-1',
  scopeType: 'organization',
  scopeId: 'org-1',
  costLimitUsd: 100,
  tokenLimit: null,
  mode: 'enforce',
  period: 'monthly',
  warnThresholdPercent: 80,
  blockHumansWhenOver: false,
  degradeModel: null,
  degradeProvider: null,
  ...over,
})

// Minimal in-memory Prisma surface covering exactly what observeBudget touches:
// budget.findMany (resolveBudget) + tokenLedgerEvent.aggregate (period usage).
const makePrisma = (budgets: MockBudget[], usage: { spentUsd: number; spentTokens: number }) => {
  const prisma = {
    budget: {
      findMany: async () =>
        budgets.map((b) => ({
          ...b,
          storageLimitBytes: null,
          costLimitUsd: b.costLimitUsd === null ? null : dec(b.costLimitUsd),
        })),
    },
    tokenLedgerEvent: {
      aggregate: async () => ({
        _sum: {
          estimatedCostAmount: dec(usage.spentUsd),
          totalTokens: usage.spentTokens,
        },
      }),
    },
  }
  return prisma as unknown as PrismaClient
}

const scope = { organizationId: 'org-1', projectId: null, teamId: null }

test('a target below its warning is observed at level ok', async () => {
  const prisma = makePrisma([budget({ mode: 'warn' })], { spentUsd: 50, spentTokens: 0 })
  const alert = await observeBudget(prisma, scope)
  assert.ok(alert)
  assert.equal(alert.level, 'ok')
  assert.equal(alert.percentUsed, 50)
})

test('a target past its warning is observed at level warn', async () => {
  const prisma = makePrisma([budget({ mode: 'warn' })], { spentUsd: 85, spentTokens: 0 })
  const alert = await observeBudget(prisma, scope)
  assert.equal(alert?.level, 'warn')
  assert.equal(alert?.percentUsed, 85)
})

test('a historical enforce or degrade target past 100% is only observed', async () => {
  for (const mode of ['enforce', 'degrade'] as const) {
    const prisma = makePrisma([budget({ mode, blockHumansWhenOver: true })], { spentUsd: 120, spentTokens: 0 })
    assert.equal((await observeBudget(prisma, scope))?.level, 'over')
  }
})

test('unlimited, off and target-less budgets produce no observation', async () => {
  for (const row of [budget({ mode: 'unlimited' }), budget({ mode: 'off' }), budget({ costLimitUsd: null })]) {
    const prisma = makePrisma([row], { spentUsd: 999, spentTokens: 0 })
    assert.equal(await observeBudget(prisma, scope), null)
  }
})

// The one hierarchy is organisation → team → project (docs/standards/team-model.md),
// so the most specific budget is the project's. The resolver used to try the
// team first, which is the inverted foreign key's order and not the model's —
// and the admin's copy described a third order.
test('budget scopes are tried project first, then team, then organisation', () => {
  assert.deepEqual(
    budgetScopeCandidates({ organizationId: 'org-1', projectId: 'project-1', teamId: 'team-1' }),
    [
      { scopeType: 'project', scopeId: 'project-1' },
      { scopeType: 'team', scopeId: 'team-1' },
      { scopeType: 'organization', scopeId: 'org-1' },
    ],
  )
  assert.deepEqual(
    budgetScopeCandidates({ organizationId: 'org-1', projectId: null, teamId: 'team-1' }),
    [
      { scopeType: 'team', scopeId: 'team-1' },
      { scopeType: 'organization', scopeId: 'org-1' },
    ],
  )
})

const nestedScope = { organizationId: 'org-1', projectId: 'project-1', teamId: 'team-1' }

test('a project budget governs over its team budget', async () => {
  const prisma = makePrisma(
    [
      budget({ scopeType: 'team', scopeId: 'team-1', mode: 'enforce' }),
      budget({ scopeType: 'project', scopeId: 'project-1', mode: 'warn' }),
    ],
    { spentUsd: 120, spentTokens: 0 },
  )
  assert.equal((await observeBudget(prisma, nestedScope))?.scopeType, 'project')
})

test('a project set to Inherit falls through to its team budget', async () => {
  const prisma = makePrisma(
    [
      budget({ scopeType: 'project', scopeId: 'project-1', mode: 'off' }),
      budget({ scopeType: 'team', scopeId: 'team-1', mode: 'warn' }),
      budget({ scopeType: 'organization', scopeId: 'org-1', mode: 'warn' }),
    ],
    { spentUsd: 120, spentTokens: 0 },
  )
  assert.equal((await observeBudget(prisma, nestedScope))?.scopeType, 'team')
})

test('an Unlimited team is exempt from the organisation target above it', async () => {
  const prisma = makePrisma(
    [
      budget({ scopeType: 'team', scopeId: 'team-1', mode: 'unlimited' }),
      budget({ scopeType: 'organization', scopeId: 'org-1', mode: 'warn' }),
    ],
    { spentUsd: 500, spentTokens: 0 },
  )
  assert.equal(
    await observeBudget(prisma, { organizationId: 'org-1', projectId: null, teamId: 'team-1' }),
    null,
  )
})
