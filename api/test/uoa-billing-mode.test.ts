import { organisationOverview } from './uoa-billing-organisation-fixtures.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { billingCreditsV1ConformanceFixture, billingRecurringAddonV1ConformanceFixtures,
  billingConsumerActionV1ConformanceFixtures } from '@unlikeotherai/billing-statement-protocol'
import { createUoaBillingCreditTopUp, createUoaBillingAutoTopUpSetup, updateUoaBillingAutoTopUp,
  disableUoaBillingAutoTopUp, recoverUoaBillingAutoTopUp, createUoaBillingRecurringAddonCheckout,
  createUoaBillingRecurringAddonCancellationPreview } from '../src/services/uoa-billing-funding.js'
import { createUoaBillingCancellationPreview, executeUoaBillingHostedAction } from '../src/services/uoa-billing-statement.js'
import { displayedBillingActionBody } from '../src/services/uoa-billing-displayed-action.js'
import { actorContext, env, prisma, statement, checkoutTariff } from './uoa-billing-statement-fixtures.js'
import type { UoaBillingClientDeps } from '../src/services/uoa-billing-client.js'

const source = <T>(value: T): T => JSON.parse(JSON.stringify(value)
  .replaceAll('deepwater', 'nessie').replaceAll('org_example', 'uoa-org')
  .replaceAll('team_example', 'uoa-team').replaceAll('user_example', 'uoa-user')) as T

const bind = (value: unknown): void => {
  if (!value || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  if ('request' in record) {
    const request = record.request as { body: Record<string, unknown> }
    request.body.billing_context = 'backend-current-context'
    record.enabled = true
    record.disabled_reason = null
  }
  for (const child of Object.values(record)) bind(child)
}

test('every funding and subscription relay preserves the original click or stays unbound', async () => {
  const credits = source(billingCreditsV1ConformanceFixture)
  const addons = source(billingRecurringAddonV1ConformanceFixtures.recurring_addons)
  const currentStatement = structuredClone(statement)
  bind(credits)
  bind(addons)
  bind(currentStatement)
  const optionId = credits.automatic_top_up.options[0]!.setup_action.request.body.option_id
  const subscription = addons.offers.flatMap((offer) => offer.actions).find((action) => action.id === 'cancel')
  assert.ok(subscription?.id === 'cancel')
  const paths: string[] = []
  for (const original of ['browser-displayed-context', undefined]) {
    const displayed = { billing_context: original }
    const calls: Array<(deps: UoaBillingClientDeps) => Promise<unknown>> = [
      (deps) => createUoaBillingCreditTopUp(prisma() as never, actorContext as never,
        { ...displayed, offerId: credits.funding_policy.offers[0]!.id }, deps),
      (deps) => createUoaBillingAutoTopUpSetup(prisma() as never, actorContext as never,
        { ...displayed, optionId }, deps),
      (deps) => updateUoaBillingAutoTopUp(prisma() as never, actorContext as never, { ...displayed, optionId }, deps),
      (deps) => disableUoaBillingAutoTopUp(prisma() as never, actorContext as never, displayed, deps),
      (deps) => recoverUoaBillingAutoTopUp(prisma() as never, actorContext as never, displayed, deps),
      (deps) => createUoaBillingRecurringAddonCheckout(prisma() as never, actorContext as never,
        { ...displayed, offerId: addons.offers[0]!.id }, deps),
      (deps) => createUoaBillingRecurringAddonCancellationPreview(prisma() as never, actorContext as never,
        { ...displayed, subscriptionId: subscription.request.body.subscription_id }, deps),
      (deps) => executeUoaBillingHostedAction(prisma() as never, actorContext as never, { ...displayed, id: 'upgrade' }, deps),
      (deps) => executeUoaBillingHostedAction(prisma() as never, actorContext as never, { ...displayed, id: 'portal' }, deps),
      (deps) => createUoaBillingCancellationPreview(prisma() as never, actorContext as never, displayed, deps),
    ]
    for (const call of calls) {
      let writes = 0
      await call({ env, fetchImpl: (async (input, init) => {
        const path = new URL(input.toString()).pathname
        const modeHeader = new Headers(init?.headers).get('x-uoa-billing-mode-protocol')
        const projection = path === '/billing/v1/organisation/overview' ? organisationOverview({ credits, statement: currentStatement })
          : path === '/billing/v1/credits' ? credits
          : path === '/billing/v1/recurring-addons' ? addons
            : path === '/billing/v2/customer-statement' ? currentStatement : null
        if (projection) {
          assert.equal(modeHeader, '1.0.0')
          return new Response(JSON.stringify(projection))
        }
        assert.equal(modeHeader, null, 'mode negotiation belongs to the read')
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        assert.equal(body.billing_context, original, path)
        assert.equal(Object.hasOwn(body, 'billing_context'), original !== undefined, path)
        writes += 1
        paths.push(path)
        if (path.endsWith('/update') || path.endsWith('/disable')) {
          return new Response(null, { status: 204, headers: { 'cache-control': 'private, no-store' } })
        }
        const result = path === '/billing/v1/recurring-addons/cancellation/preview'
          ? source(billingRecurringAddonV1ConformanceFixtures.cancellation_preview)
          : path === '/billing/v1/cancellation/preview'
            ? source(billingConsumerActionV1ConformanceFixtures.cancellation_preview)
            : path.endsWith('/checkout-session') ? { checkout_session_id: 'cs_test_mode',
              checkout_url: 'https://checkout.stripe.com/c/pay/mode',
              expires_at: '2026-11-07T20:00:00.000Z', tariff: checkoutTariff }
              : path.endsWith('/portal-session') ? { portal_url: 'https://billing.stripe.com/p/session/mode' }
                : { redirect_url: 'https://checkout.stripe.com/c/pay/mode' }
        return new Response(JSON.stringify(result))
      }) as typeof fetch })
      assert.equal(writes, 1, 'a click sends exactly one mutation')
    }
  }
  assert.equal(new Set(paths).size, 10)
})

test('malformed displayed or current contexts cannot be replaced by a fresh binding', () => {
  for (const invalid of ['', 'x'.repeat(2049), null, 1]) {
    assert.throws(() => displayedBillingActionBody({ billing_context: 'fresh' },
      { billing_context: invalid } as never), { code: 'BILLING_CONTEXT_INVALID', statusCode: 400 })
    assert.throws(() => displayedBillingActionBody({ billing_context: invalid }, {}),
      { code: 'UOA_BILLING_RESPONSE_INVALID', statusCode: 502 })
  }
})
