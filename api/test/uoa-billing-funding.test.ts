import { organisationOverview, organisationCapabilities } from './uoa-billing-organisation-fixtures.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  billingCreditsV1ConformanceFixture,
  billingRecurringAddonV1ConformanceFixtures,
  type BillingOrganisationFinancialTypes as Financial,
  type BillingOrganisationFinancialScopeV1,
} from '@unlikeotherai/billing-statement-protocol'

import {
  confirmUoaBillingRecurringAddonCancellation,
  createUoaBillingAutoTopUpSetup,
  createUoaBillingCreditTopUp,
  createUoaBillingRecurringAddonCancellationPreview,
  createUoaBillingRecurringAddonCheckout,
  getUoaBillingCredits,
  getUoaBillingRecurringAddons,
  updateUoaBillingAutoTopUp,
} from '../src/services/uoa-billing-funding.js'
import {
  UoaBillingError,
  NESSIE_UOA_BILLING_APP_KEY_ENV,
} from '../src/services/uoa-billing-client.js'
import {
  actorContext,
  env,
  prisma,
  subjectBody,
} from './uoa-billing-statement-fixtures.js'

const exactSubject = {
  user_id: 'uoa-user',
  organisation_id: 'uoa-org',
  team_id: 'uoa-team',
}

const bindFixture = <T>(value: T): T => JSON.parse(
  JSON.stringify(value)
    .replaceAll('deepwater', 'nessie')
    .replaceAll('org_example', 'uoa-org')
    .replaceAll('team_example', 'uoa-team')
    .replaceAll('user_example', 'uoa-user'),
) as T

const credits = bindFixture({
  ...billingCreditsV1ConformanceFixture,
  subject: exactSubject,
})

const recurringAddons = bindFixture({
  ...billingRecurringAddonV1ConformanceFixtures.recurring_addons,
  subject: exactSubject,
})
const addonScope: BillingOrganisationFinancialScopeV1 = { ...organisationCapabilities().financial_scope!, mode: 'sandbox' }
const addonCapability = { ...organisationCapabilities(), financial_scope: addonScope }

test('loads exact shared credits and recurring add-ons for the active team', async () => {
  const requests: Array<{ body: unknown; path: string }> = []
  const fetchImpl = (async (input, init) => {
    const path = new URL(input.toString()).pathname
    requests.push({
      body: JSON.parse(String(init?.body)) as unknown,
      path,
    })
    return new Response(JSON.stringify(
      path === '/billing/v1/credits' ? credits : path === '/billing/v1/organisation/capabilities'
        ? addonCapability : recurringAddons,
    ))
  }) as typeof fetch

  const [creditResult, addonResult] = await Promise.all([
    getUoaBillingCredits(prisma() as never, actorContext as never, {
      env,
      fetchImpl,
    }),
    getUoaBillingRecurringAddons(prisma() as never, actorContext as never, {
      env,
      fetchImpl,
    }, addonScope),
  ])

  assert.equal(creditResult.credit_balance.label, 'Remaining credits')
  assert.equal(addonResult.product.identifier, 'nessie')
  assert.deepEqual(
    requests.sort((left, right) => left.path.localeCompare(right.path)),
    [
      { body: subjectBody, path: '/billing/v1/credits' },
      { body: subjectBody, path: '/billing/v1/organisation/capabilities' },
      { body: subjectBody, path: '/billing/v1/recurring-addons' },
    ],
  )
})

test('rejects cross-product and cross-team funding projections', async () => {
  for (const response of [
    {
      ...credits,
      storefront: { ...credits.storefront, identifier: 'deepwater' },
    },
    {
      ...credits,
      subject: { ...credits.subject, team_id: 'other-team' },
    },
  ]) {
    await assert.rejects(
      getUoaBillingCredits(
        prisma() as never,
        actorContext as never,
        {
          env,
          fetchImpl: (async () =>
            new Response(JSON.stringify(response))) as typeof fetch,
        },
      ),
      (error: unknown) =>
        error instanceof UoaBillingError
        && error.code === 'UOA_BILLING_RESPONSE_INVALID',
    )
  }
})

test('add-on publication refuses an intervening mode or revision change and current authority loss', async () => {
  for (const change of ['mode', 'revision', 'epoch', 'organisation', 'collection', 'authority'] as const) {
    const capability = structuredClone(addonCapability)
    const addons = structuredClone(recurringAddons)
    if (change === 'mode') capability.financial_scope.mode = 'live'
    if (change === 'revision') capability.financial_scope.revision += 1
    if (change === 'epoch') capability.financial_scope.epoch = '2026-11-08T00:00:00.000Z'
    if (change === 'collection') addons.collection.stripe_mode = 'live'
    if (change === 'organisation') capability.financial_scope.organisation_id = 'another-org'
    const verdict = change === 'authority' ? { ...capability, financial_scope: undefined,
      capabilities: { can_view_billing: false, can_manage_billing: false } } : capability
    const requests: string[] = []
    await assert.rejects(getUoaBillingRecurringAddons(prisma() as never, actorContext as never, {
      env, fetchImpl: (async (input) => {
        const path = new URL(String(input)).pathname
        requests.push(path)
        return Response.json(path === '/billing/v1/recurring-addons' ? addons : verdict)
      }) as typeof fetch,
    }, addonScope), { code: change === 'authority' ? 'UOA_BILLING_FORBIDDEN'
      : change === 'organisation' ? 'UOA_BILLING_RESPONSE_INVALID' : 'BILLING_CONTEXT_STALE' })
    assert.deepEqual(requests, ['/billing/v1/recurring-addons', '/billing/v1/organisation/capabilities'])
  }
})

test('organisation add-ons accept explicit null team and retain the original displayed checkout binding', async () => {
  const serialized = JSON.stringify(recurringAddons).replaceAll('"team_id":"uoa-team"', '"team_id":null')
  const addons = JSON.parse(serialized) as Financial['addons_response']
  for (const offer of addons.offers) for (const action of offer.actions) {
    action.enabled = true
    action.disabled_reason = null
    Object.assign(action.request.body, { billing_context: 'newly-refetched-binding' })
  }
  const actor = { ...actorContext, tenant: { organizationId: actorContext.tenant.organizationId } }
  const storage = { ...prisma(), organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) } }
  const requests: Array<{ path: string; body: Record<string, unknown> }> = []
  const deps = { env: { ...env, [NESSIE_UOA_BILLING_APP_KEY_ENV]: undefined },
    fetchImpl: (async (input, init) => {
      const path = new URL(String(input)).pathname
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      requests.push({ path, body })
      assert.equal(body.team_id, null)
      assert.equal(new Headers(init?.headers).get('x-uoa-app-key'), env.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE)
      return Response.json(path === '/billing/v1/organisation/capabilities'
        ? { ...addonCapability, subject: { ...subjectBody, team_id: null } }
        : path === '/billing/v1/recurring-addons' ? addons
        : { redirect_url: 'https://checkout.stripe.com/c/pay/organisation-addon' })
    }) as typeof fetch }
  await getUoaBillingRecurringAddons(storage as never, actor as never, deps, addonScope)
  await createUoaBillingRecurringAddonCheckout(storage as never, actor as never,
    { offerId: addons.offers[0]!.id, billing_context: 'original-displayed-binding' }, deps)
  assert.equal(requests.at(-1)?.body.billing_context, 'original-displayed-binding')
  assert.deepEqual(requests.map((request) => request.path), [
    '/billing/v1/recurring-addons', '/billing/v1/organisation/capabilities',
    '/billing/v1/recurring-addons', '/billing/v1/recurring-addons/checkout',
  ])
})

test('re-fetches and relays the exact frozen credit top-up action', async () => {
  const requests: Array<{ body: unknown; path: string }> = []
  const offer = credits.funding_policy.offers[0]
  assert.ok(offer)

  const result = await createUoaBillingCreditTopUp(
    prisma() as never,
    actorContext as never,
    { offerId: offer.id },
    {
      env,
      fetchImpl: (async (input, init) => {
        const path = new URL(input.toString()).pathname
        requests.push({
          body: JSON.parse(String(init?.body)) as unknown,
          path,
        })
        return new Response(JSON.stringify(
          path === '/billing/v1/organisation/overview'
            ? organisationOverview({ credits })
            : { redirect_url: 'https://checkout.stripe.com/c/pay/credits' },
        ))
      }) as typeof fetch,
    },
  )

  assert.equal(
    result.redirect_url,
    'https://checkout.stripe.com/c/pay/credits',
  )
  assert.deepEqual(requests, [
    { body: subjectBody, path: '/billing/v1/organisation/overview' },
    {
      body: offer.action.request.body,
      path: '/billing/v1/credits/top-up-checkout',
    },
  ])
})

test('credits are read and bought in the region currency under the credits protocol', async () => {
  const usd = credits.funding_policy.offers[0]
  assert.ok(usd)
  const eur = {
    ...usd, id: 'credits-eur-50', key: 'eur-50', name: 'EUR 50',
    payment_amount: { amount: '50', amount_minor: '5000', currency: 'EUR' as const, display: '€50.00' },
    credits_received: { credits: '57320', display: '57,320 credits',
      usd_equivalent: { amount: '57.32', currency: 'USD' as const, display: 'US$57.32' } },
    credit_rate: { currency: 'EUR' as const, usd_per_unit: '1.1464', source: 'stripe' as const,
      as_of: '2026-10-12T12:00:00.000Z', display: 'At today\'s rate, 1 EUR = 1.1464 USD.' },
    action: { ...usd.action, request: { ...usd.action.request,
      body: { ...usd.action.request.body, offer_id: 'credits-eur-50' } } },
  }
  const regional = { ...credits, funding_policy: { ...credits.funding_policy, offers: [eur] } }
  const requests: Array<{ body: unknown; headers: Headers; path: string }> = []
  const fetchImpl = (async (input, init) => {
    const path = new URL(input.toString()).pathname
    requests.push({ body: JSON.parse(String(init?.body)) as unknown, headers: new Headers(init?.headers), path })
    return new Response(JSON.stringify(path === '/billing/v1/credits' ? regional
      : path === '/billing/v1/organisation/overview' ? organisationOverview({ credits: regional }) : { redirect_url: 'https://checkout.stripe.com/c/pay/credits-eur' }))
  }) as typeof fetch

  const read = await getUoaBillingCredits(prisma() as never, actorContext as never, { env, fetchImpl })
  assert.deepEqual(read.funding_policy.offers.map((offer) => offer.payment_amount.currency), ['EUR'])
  const result = await createUoaBillingCreditTopUp(prisma() as never, actorContext as never, { offerId: eur.id },
    { env, fetchImpl })
  assert.equal(result.redirect_url, 'https://checkout.stripe.com/c/pay/credits-eur')
  assert.deepEqual(requests.map((request) => request.path),
    ['/billing/v1/credits', '/billing/v1/organisation/overview', '/billing/v1/credits/top-up-checkout'])
  for (const request of requests) {
    assert.equal(request.headers.get('x-uoa-billing-credits-protocol'), '2.3.0', request.path)
  }
  assert.deepEqual(requests[2]?.body, eur.action.request.body)
})

test('localized credit reads and actions negotiate presentation without changing frozen action bodies', async () => {
  const requests: Array<{ body: unknown; headers: Headers; path: string }> = []
  const offer = credits.funding_policy.offers[0]
  assert.ok(offer)
  await createUoaBillingCreditTopUp(
    prisma() as never,
    actorContext as never,
    { offerId: offer.id },
    {
      env,
      presentationLocale: 'de',
      fetchImpl: (async (input, init) => {
        const path = new URL(input.toString()).pathname
        requests.push({
          body: JSON.parse(String(init?.body)) as unknown,
          headers: new Headers(init?.headers),
          path,
        })
        return new Response(JSON.stringify(path === '/billing/v1/organisation/overview'
          ? organisationOverview({ credits })
          : { redirect_url: 'https://checkout.stripe.com/c/pay/credits' }))
      }) as typeof fetch,
    },
  )

  assert.equal(requests.length, 2)
  for (const request of requests) {
    assert.equal(request.headers.get('x-uoa-billing-presentation'), '1.5.0')
    assert.equal(request.headers.get('x-uoa-billing-locale'), 'de')
  }
  assert.deepEqual(requests[0]?.body, subjectBody)
  assert.deepEqual(requests[1]?.body, offer.action.request.body)
})

test('selects only an exact UOA-authored auto-top-up option', async () => {
  const option = credits.automatic_top_up.options[0]
  assert.ok(option)
  const optionId = option.update_action.request.body.option_id
  const requests: Array<{ body: unknown; path: string }> = []

  await updateUoaBillingAutoTopUp(
    prisma() as never,
    actorContext as never,
    { optionId },
    {
      env,
      fetchImpl: (async (input, init) => {
        const path = new URL(input.toString()).pathname
        requests.push({
          body: JSON.parse(String(init?.body)) as unknown,
          path,
        })
        if (path === '/billing/v1/organisation/overview') {
          return new Response(JSON.stringify(organisationOverview({ credits })))
        }
        return new Response(null, {
          headers: { 'Cache-Control': 'private, no-store' },
          status: 204,
        })
      }) as typeof fetch,
    },
  )

  assert.deepEqual(requests, [
    { body: subjectBody, path: '/billing/v1/organisation/overview' },
    {
      body: option.update_action.request.body,
      path: '/billing/v1/credits/auto-top-up/update',
    },
  ])

  await assert.rejects(
    updateUoaBillingAutoTopUp(
      prisma() as never,
      actorContext as never,
      { optionId: 'forged-option' },
      {
        env,
        fetchImpl: (async () =>
          new Response(JSON.stringify(organisationOverview({ credits })))) as typeof fetch,
      },
    ),
    (error: unknown) =>
      error instanceof UoaBillingError
      && error.code === 'UOA_BILLING_ACTION_INVALID',
  )
})

test('an automatic reload in the region currency is read, set up and updated under credits protocol 2.3.0',
  async () => {
    const usd = credits.automatic_top_up.options[0]
    assert.ok(usd)
    const eurId = 'reload_eur_10'
    const withId = <T extends { request: { body: Record<string, unknown> } }>(action: T): T =>
      ({ ...action, request: { ...action.request, body: { ...action.request.body, option_id: eurId } } })
    const eur = {
      ...usd, selected: false, label: 'EUR 10 below EUR 2', refill_offer_id: 'eur_10',
      threshold: { credits: '2292', display: '2,292 credits',
        usd_equivalent: { amount: '2.292', currency: 'USD' as const, display: 'US$2.29' } },
      threshold_value: { amount: '2', amount_minor: '200', currency: 'EUR' as const, display: '€2.00' },
      refill_payment_amount: { amount: '10', amount_minor: '1000', currency: 'EUR' as const, display: '€10.00' },
      refill_credits_received: { credits: '11464', display: '11,464 credits',
        usd_equivalent: { amount: '11.464', currency: 'USD' as const, display: 'US$11.46' } },
      credit_rate: { currency: 'EUR' as const, usd_per_unit: '1.1464', source: 'stripe' as const,
        as_of: '2026-10-12T12:00:00.000Z', display: 'At today\'s rate, 1 EUR = 1.1464 USD.' },
      monthly_cap: { amount: '40', amount_minor: '4000', currency: 'EUR' as const, display: '€40.00' },
      setup_action: { ...withId(usd.setup_action), enabled: true, disabled_reason: null },
      update_action: withId(usd.update_action),
    }
    const regional = { ...credits, automatic_top_up: { ...credits.automatic_top_up, options: [usd, eur] } }
    const requests: Array<{ headers: Headers; path: string }> = []
    const fetchImpl = (async (input, init) => {
      const path = new URL(input.toString()).pathname
      requests.push({ headers: new Headers(init?.headers), path })
      if (path === '/billing/v1/credits') return new Response(JSON.stringify(regional))
      if (path === '/billing/v1/organisation/overview') return Response.json(organisationOverview({ credits: regional }))
      if (path.endsWith('/setup')) {
        return new Response(JSON.stringify({ redirect_url: 'https://checkout.stripe.com/c/pay/reload-eur' }))
      }
      return new Response(null, { headers: { 'Cache-Control': 'private, no-store' }, status: 204 })
    }) as typeof fetch

    const read = await getUoaBillingCredits(prisma() as never, actorContext as never, { env, fetchImpl })
    assert.ok('options' in read.automatic_top_up)
    assert.equal(read.automatic_top_up.options[1]?.threshold_value?.display, '€2.00')
    const setup = await createUoaBillingAutoTopUpSetup(prisma() as never, actorContext as never, { optionId: eurId },
      { env, fetchImpl })
    assert.equal(setup.redirect_url, 'https://checkout.stripe.com/c/pay/reload-eur')
    await updateUoaBillingAutoTopUp(prisma() as never, actorContext as never, { optionId: eurId }, { env, fetchImpl })
    assert.deepEqual(requests.map((request) => request.path), ['/billing/v1/credits', '/billing/v1/organisation/overview',
      '/billing/v1/credits/auto-top-up/setup', '/billing/v1/organisation/overview', '/billing/v1/credits/auto-top-up/update'])
    for (const request of requests) {
      assert.equal(request.headers.get('x-uoa-billing-credits-protocol'), '2.3.0', request.path)
    }
  })

test('relays only the frozen add-on cancellation and opaque confirmation', async () => {
  const offer = recurringAddons.offers[0]
  const cancelAction = offer?.actions.find((action) => action.id === 'cancel')
  assert.ok(cancelAction?.id === 'cancel')
  const subscriptionId = cancelAction.request.body.subscription_id
  const preview = bindFixture(
    billingRecurringAddonV1ConformanceFixtures.cancellation_preview,
  )
  const requests: Array<{ body: unknown; path: string }> = []

  const previewResult =
    await createUoaBillingRecurringAddonCancellationPreview(
      prisma() as never,
      actorContext as never,
      { subscriptionId },
      {
        env,
        fetchImpl: (async (input, init) => {
          const path = new URL(input.toString()).pathname
          requests.push({
            body: JSON.parse(String(init?.body)) as unknown,
            path,
          })
          return new Response(JSON.stringify(
            path === '/billing/v1/recurring-addons'
              ? recurringAddons
              : preview,
          ))
        }) as typeof fetch,
      },
    )

  assert.equal(previewResult.subscription.id, subscriptionId)
  assert.deepEqual(requests, [
    { body: subjectBody, path: '/billing/v1/recurring-addons' },
    {
      body: cancelAction.request.body,
      path: '/billing/v1/recurring-addons/cancellation/preview',
    },
  ])

  let confirmationBody: unknown
  const confirmation = await confirmUoaBillingRecurringAddonCancellation(
    prisma() as never,
    actorContext as never,
    {
      choice: 'cancel_addon',
      idempotency_key: preview.idempotency_key,
      preview_token: preview.preview_token,
    },
    {
      env,
      fetchImpl: (async (_input, init) => {
        confirmationBody = JSON.parse(String(init?.body)) as unknown
        return new Response(JSON.stringify(bindFixture(
          billingRecurringAddonV1ConformanceFixtures.cancellation_confirmation,
        )))
      }) as typeof fetch,
    },
  )
  assert.equal(confirmation.status, 'scheduled')
  assert.deepEqual(confirmationBody, preview.confirm_action.body)
})
