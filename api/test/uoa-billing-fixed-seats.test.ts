import { organisationOverview } from './uoa-billing-organisation-fixtures.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { executeUoaBillingHostedAction } from '../src/services/uoa-billing-statement.js'
import { actionBody, actorContext, checkoutTariff, env, prisma, statement } from './uoa-billing-statement-fixtures.js'

test('fixed-seat checkout requires selected quantity and keeps UOA unit quote', async () => {
  const fixed = structuredClone(statement)
  fixed.plan.monthly_subscription.charge_basis = 'per_seat'
  fixed.plan.monthly_subscription.seat_policy = 'fixed'
  fixed.plan.monthly_subscription.seat_timing = 'prorated'
  fixed.plan.monthly_subscription.amount_role = 'per_seat_unit'
  const quote = structuredClone(checkoutTariff)
  quote.monthly_subscription.charge_basis = 'per_seat'
  quote.monthly_subscription.seat_policy = 'fixed'
  quote.monthly_subscription.seat_timing = 'prorated'
  quote.monthly_subscription.amount_role = 'per_seat_unit'
  const sent: unknown[] = []
  const deps = { env, fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(input.toString()).pathname
    sent.push(JSON.parse(String(init?.body)) as unknown)
    return new Response(JSON.stringify(path === '/billing/v1/organisation/overview' ? organisationOverview({ statement: fixed }) : {
      checkout_session_id: 'cs_test_fixed', checkout_url: 'https://checkout.stripe.com/c/pay/fixed',
      expires_at: '2026-07-20T20:00:00.000Z', tariff: quote,
    }))
  }) as typeof fetch }
  await assert.rejects(executeUoaBillingHostedAction(prisma() as never,
    actorContext as never, { id: 'upgrade' }, deps), { code: 'UOA_BILLING_ACTION_INVALID' })
  assert.equal(sent.length, 1)
  await executeUoaBillingHostedAction(prisma() as never,
    actorContext as never, { id: 'upgrade', fixedSeatQuantity: 12 }, deps)
  assert.deepEqual(sent.at(-1), { ...actionBody, fixed_seat_quantity: 12 })
  for (const action of fixed.actions) Object.assign(action.request.body, { billing_context: 'backend-current' })
  await executeUoaBillingHostedAction(prisma() as never, actorContext as never,
    { id: 'upgrade', fixedSeatQuantity: 12, billing_context: 'browser-original' }, deps)
  assert.deepEqual(sent.at(-1), { ...actionBody, fixed_seat_quantity: 12, billing_context: 'browser-original' })
  await assert.rejects(executeUoaBillingHostedAction(prisma() as never,
    actorContext as never, { id: 'upgrade', fixedSeatQuantity: 0 }, deps), { code: 'UOA_BILLING_ACTION_INVALID' })
})
