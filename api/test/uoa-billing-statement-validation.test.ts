import assert from 'node:assert/strict'
import test from 'node:test'
import { UoaBillingError } from '../src/services/uoa-billing-client.js'
import { getUoaBillingStatement } from '../src/services/uoa-billing-statement.js'
import { actorContext, env, prisma, statement } from './uoa-billing-statement-fixtures.js'

test('rejects period, private billing fields, portfolio product, and exact snapshot drift', async () => {
  const snapshot = statement.pinned_inputs.ledger_snapshots[0]
  const invalidStatements = [
    {
      ...statement,
      period: {
        ...statement.period,
        key: '2026-06',
      },
    },
    {
      ...statement,
      plan: {
        ...statement.plan,
        markup_bps: 2000,
      },
    },
    {
      ...statement,
      plan: {
        ...statement.plan,
        provider_cost: { amount: '1', currency: 'USD', display: '$1' },
      },
    },
    {
      ...statement,
      connected_service_usage: { statement_product: 'deepwater' },
    },
    {
      ...statement,
      pinned_inputs: {
        ...statement.pinned_inputs,
        ledger_snapshots: [{
          ...snapshot,
          cursor: `mup_${'2'.repeat(32)}`,
        }],
      },
    },
    {
      ...statement,
      pinned_inputs: {
        ...statement.pinned_inputs,
        ledger_snapshots: [{
          ...snapshot,
          contract: 'metering-usage-v1',
          group_by: 'service',
        }],
      },
    },
  ]

  for (const invalidStatement of invalidStatements) {
    await assert.rejects(
      getUoaBillingStatement(
        prisma() as never,
        actorContext as never,
        '2026-07',
        {
          env,
          fetchImpl: (async () =>
            new Response(JSON.stringify(invalidStatement))) as typeof fetch,
        },
      ),
      (error: unknown) =>
        error instanceof UoaBillingError
        && error.code === 'UOA_BILLING_RESPONSE_INVALID',
    )
  }
})
