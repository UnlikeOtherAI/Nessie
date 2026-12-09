import assert from 'node:assert/strict'
import test from 'node:test'

import type { BudgetAlertSnapshot } from '@nessie/runtime'
import { maybeEmitBudgetAlerts, observeRunBudget } from './budget-alert.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const PERIOD_START = new Date('2026-07-01T00:00:00.000Z')

const snapshot = (over: Partial<BudgetAlertSnapshot> = {}): BudgetAlertSnapshot => ({
  organizationId: 'org-1',
  scopeType: 'organization',
  scopeId: 'org-1',
  mode: 'warn',
  period: 'monthly',
  periodStart: PERIOD_START,
  spentUsd: 85,
  costLimitUsd: 100,
  spentTokens: 0,
  tokenLimit: null,
  percentUsed: 85,
  warnThresholdPercent: 80,
  level: 'warn',
  ...over,
})

type Recorded = {
  alerts: Array<{ scopeType: string; scopeId: string; periodStart: string; kind: string }>
  events: string[]
  enqueued: Array<{ topic: string; idempotencyKey?: string }>
}

const makeDeps = (state: Recorded, opts: { throwOnEvent?: boolean } = {}) => {
  const deps = {
    prisma: {
      budgetAlert: {
        createMany: async ({
          data,
        }: {
          data: Array<{ scopeType: string; scopeId: string; periodStart: Date; kind: string }>
        }) => {
          let count = 0
          for (const row of data) {
            const key = `${row.scopeType}:${row.scopeId}:${row.periodStart.toISOString()}:${row.kind}`
            if (state.alerts.some((a) => `${a.scopeType}:${a.scopeId}:${a.periodStart}:${a.kind}` === key)) {
              continue
            }
            state.alerts.push({
              scopeType: row.scopeType,
              scopeId: row.scopeId,
              periodStart: row.periodStart.toISOString(),
              kind: row.kind,
            })
            count += 1
          }
          return { count }
        },
      },
      taskEvent: {
        create: async ({ data }: { data: { eventType: string } }) => {
          if (opts.throwOnEvent) throw new Error('taskEvent boom')
          state.events.push(data.eventType)
          return {}
        },
      },
      organization: { findUnique: async () => ({ name: 'Acme' }) },
      project: { findUnique: async () => ({ name: 'Proj' }) },
      team: { findUnique: async () => ({ name: 'Squad' }) },
      // The dispatch now goes through the shared Prisma `enqueueQueueJob`, the
      // same primitive every other worker enqueue uses, rather than the raw
      // pg-pool `PgQueueProvider.enqueue` with its different conflict
      // semantics. Its tagged template interpolates the topic first; the
      // idempotency key is read by what it is, not by its position.
      $executeRaw: async (query: { values: unknown[] }) => {
        state.enqueued.push({
          topic: String(query.values[0]),
          idempotencyKey: query.values.find((value): value is string =>
            typeof value === 'string' && value.startsWith('budget-alert:')),
        })
        return 1
      },
    },
  } as unknown as ExecutionDependencies
  return deps
}

const context = { run: { id: 'run-1' }, task: { id: 'task-1' } } as unknown as RunContext

test('threshold crossing fires exactly once per period (durable dedupe)', async () => {
  const state: Recorded = { alerts: [], events: [], enqueued: [] }
  const deps = makeDeps(state)

  await maybeEmitBudgetAlerts(deps, context, snapshot())
  await maybeEmitBudgetAlerts(deps, context, snapshot())

  assert.equal(state.events.length, 1)
  assert.equal(state.events[0], 'budget.threshold_alert')
  assert.equal(state.enqueued.length, 1)
  assert.equal(state.enqueued[0]?.topic, 'budget.alert-dispatch')
  assert.match(state.enqueued[0]?.idempotencyKey ?? '', /^budget-alert:organization:org-1:.*:threshold$/)
})

test('no alert below the warn threshold', async () => {
  const state: Recorded = { alerts: [], events: [], enqueued: [] }
  const deps = makeDeps(state)

  await maybeEmitBudgetAlerts(deps, context, snapshot({ level: 'ok', percentUsed: 40, spentUsd: 40 }))

  assert.equal(state.events.length, 0)
  assert.equal(state.enqueued.length, 0)
})

test('a run far past a historical enforce target only alerts, and carries on', async () => {
  const state: Recorded = { alerts: [], events: [], enqueued: [] }
  const deps = makeDeps(state)
  const decimal = (value: number) => ({ toNumber: () => value })
  Object.assign(deps.prisma, {
    budget: { findMany: async () => [{ organizationId: 'org-1', scopeType: 'organization', scopeId: 'org-1',
      costLimitUsd: decimal(1), tokenLimit: null, storageLimitBytes: null, mode: 'enforce', period: 'monthly',
      warnThresholdPercent: 80 }] },
    tokenLedgerEvent: { aggregate: async () => ({ _sum: { estimatedCostAmount: decimal(500), totalTokens: 9 } }) },
  })

  await observeRunBudget(deps, context, { actorContext: { tenant: { organizationId: 'org-1' } } } as never)

  assert.deepEqual(state.alerts.map((alert) => alert.kind), ['threshold'])
  assert.equal(state.enqueued.length, 1)
})

test('a failed usage read never stops the run', async () => {
  const deps = { prisma: { budget: { findMany: async () => { throw new Error('db down') } } } }
  await assert.doesNotReject(observeRunBudget(deps as unknown as ExecutionDependencies, context,
    { actorContext: { tenant: { organizationId: 'org-1' } } } as never))
})

test('emission is best-effort: a write failure never throws', async () => {
  const state: Recorded = { alerts: [], events: [], enqueued: [] }
  const deps = makeDeps(state, { throwOnEvent: true })

  await assert.doesNotReject(
    maybeEmitBudgetAlerts(deps, context, snapshot()),
  )
})

test('no snapshot means nothing is emitted', async () => {
  const state: Recorded = { alerts: [], events: [], enqueued: [] }
  const deps = makeDeps(state)

  await maybeEmitBudgetAlerts(deps, context, null)

  assert.equal(state.events.length, 0)
  assert.equal(state.enqueued.length, 0)
})
