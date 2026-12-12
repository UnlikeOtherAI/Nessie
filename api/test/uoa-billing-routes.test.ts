import assert from 'node:assert/strict'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'
import { registerBillingRoutes } from '../src/routes/billing.js'

const context = (
  role: 'member' | 'owner' | 'admin',
): AuthorizedActionContext => ({
  actionContext: { requestId: `billing-${role}` },
  actor: {
    actorId: '00000000-0000-4000-8000-000000000001',
    actorType: 'user',
    roles: [role],
  },
  tenant: {
    organizationId: '00000000-0000-4000-8000-000000000002',
    projectId: '00000000-0000-4000-8000-000000000003',
    teamId: '00000000-0000-4000-8000-000000000004',
  },
})

const makeApp = (role: 'member' | 'owner' | 'admin') => {
  const app = Fastify({ logger: false })
  registerBillingRoutes(app, {
    prisma: {
      billingOrganizationAttentionReconciliation: {
        upsert: async () => ({ generation: 1n }),
      },
    },
    requireActorContext: () => context(role),
  } as never)
  return app
}

test('money action bodies accept only an optional original context and independently permitted seats', async () => {
  const app = makeApp('owner')
  try {
    const paths = ['/api/v1/billing-platform/billing/credits/top-ups/offer-1',
      '/api/v1/billing-platform/billing/credits/auto-top-up/options/option-1/setup',
      '/api/v1/billing-platform/billing/credits/auto-top-up/options/option-1/select',
      '/api/v1/billing-platform/billing/credits/auto-top-up/disable', '/api/v1/billing-platform/billing/credits/auto-top-up/recover',
      '/api/v1/billing-platform/billing/recurring-addons/offers/offer-1/subscribe',
      '/api/v1/billing-platform/billing/recurring-addons/subscriptions/sub-1/cancellation/preview',
      '/api/v1/billing-platform/billing/cancellation/preview', '/api/v1/billing-platform/billing/actions/upgrade', '/api/v1/billing-platform/billing/actions/portal']
    for (const url of paths) {
      for (const payload of [{ billing_context: '' }, { billing_context: 'x'.repeat(2049) },
        { billing_context: null }, { billing_context: 'opaque', stripe_mode: 'live' },
        { billing_context: 'opaque', body: {} }]) {
        const response = await app.inject({ method: 'POST', url, payload })
        assert.equal(response.statusCode, 400, `${url} ${JSON.stringify(payload)}`)
        assert.equal(response.json().error.code, 'VALIDATION_ERROR')
      }
      for (const payload of [{}, { billing_context: 'original-display-context' }]) {
        const response = await app.inject({ method: 'POST', url, payload })
        assert.equal(response.statusCode, 503, `${url} reaches unconfigured UOA`)
      }
    }
  } finally { await app.close() }
})

test('legacy summary and direct action routes are removed', async () => {
  const app = makeApp('owner')
  try {
    for (const request of [
      { method: 'GET' as const, url: '/api/v1/billing-platform/billing/subscription' },
      { method: 'POST' as const, url: '/api/v1/billing-platform/billing/checkout' },
      { method: 'POST' as const, url: '/api/v1/billing-platform/billing/portal' },
    ]) {
      const response = await app.inject(request)
      assert.equal(response.statusCode, 404, request.url)
    }
  } finally {
    await app.close()
  }
})

test('browser cannot submit an action path, subject, or request body', async () => {
  const app = makeApp('owner')
  try {
    const response = await app.inject({
      method: 'POST',
      payload: {
        path: 'https://example.com',
        organisation_id: 'other-org',
      },
      url: '/api/v1/billing-platform/billing/actions/upgrade',
    })
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error.code, 'VALIDATION_ERROR')
  } finally {
    await app.close()
  }
})

test('confirmation accepts no fields beyond the opaque UOA protocol', async () => {
  const app = makeApp('owner')
  try {
    const response = await app.inject({
      method: 'POST',
      payload: {
        preview_token: `uoa_cancel_${'t'.repeat(43)}`,
        idempotency_key: `uoa_confirm_${'i'.repeat(43)}`,
        selection: 'current_service',
        service_ids: ['forged-service'],
      },
      url: '/api/v1/billing-platform/billing/cancellation/confirm',
    })
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error.code, 'VALIDATION_ERROR')
  } finally {
    await app.close()
  }
})

test('local roles never preempt UOA billing authority', async () => {
  const app = makeApp('member')
  try {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/billing-platform/billing/overview?locale=en-GB',
    })
    // The empty test deployment is unconfigured. Crucially, this is not a
    // local-role 403; UOA is the only billing-manager authority.
    assert.equal(response.statusCode, 503)
  } finally {
    await app.close()
  }
})

test('the retired team credit projection is unreachable for every local role', async () => {
  for (const role of ['member', 'owner', 'admin'] as const) {
    const app = makeApp(role)
    try {
      for (const url of ['/api/v1/billing-platform/billing/credits?locale=en-GB', '/api/v1/billing-platform/billing/statement?locale=en-GB']) {
        const response = await app.inject({ method: 'GET', url })
        assert.equal(response.statusCode, 404)
      }
    } finally { await app.close() }
  }
})

test('customer billing queries require one supported locale and reject extra fields', async () => {
  const app = makeApp('owner')
  try {
    for (const url of [
      '/api/v1/billing-platform/billing/overview?locale=cs-CZ',
      '/api/v1/billing-platform/billing/overview?locale=cs&extra=1',
      '/api/v1/billing-platform/billing/overview?locale=cs&locale=de',
    ]) {
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 400, url)
    }
    const valid = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/billing/overview?locale=cs' })
    assert.equal(valid.statusCode, 503, 'a supported locale reaches the unconfigured UOA service')
    const legacy = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/billing/overview' })
    assert.equal(legacy.statusCode, 503, 'an omitted locale preserves legacy English behavior')
  } finally {
    await app.close()
  }
})

test('add-on reads require the exact displayed organisation financial scope', async () => {
  const app = makeApp('member')
  const scope = new URLSearchParams({ billing_organisation_id: 'uoa-org', billing_mode: 'sandbox',
    billing_epoch: '2026-11-07T00:00:00.000Z', billing_revision: '0' })
  try {
    for (const query of ['', `${scope}&extra=1`, String(scope).replace('billing_revision=0', 'billing_revision=-1'),
      `${scope}&billing_revision=1`]) {
      const response = await app.inject({ method: 'GET', url: `/api/v1/billing-platform/billing/recurring-addons?${query}` })
      assert.equal(response.statusCode, 400)
    }
    const valid = await app.inject({ method: 'GET', url: `/api/v1/billing-platform/billing/recurring-addons?${scope}` })
    assert.equal(valid.statusCode, 503, 'local membership never replaces the upstream manager verdict')
  } finally { await app.close() }
})

test('purchase status requires an exact opaque id and supported locale', async () => {
  const app = makeApp('owner')
  try {
    for (const url of [
      '/api/v1/billing-platform/billing/credits/purchase-status?locale=cs',
      '/api/v1/billing-platform/billing/credits/purchase-status?locale=cs&purchase_id=',
      '/api/v1/billing-platform/billing/credits/purchase-status?locale=cs&purchase_id=p-1&extra=x',
      '/api/v1/billing-platform/billing/credits/purchase-status?locale=cs&purchase_id=p-1&purchase_id=p-2',
      '/api/v1/billing-platform/billing/credits/purchase-status?locale=cs-CZ&purchase_id=p-1',
    ]) {
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 400, url)
    }
    const valid = await app.inject({
      method: 'GET', url: '/api/v1/billing-platform/billing/credits/purchase-status?locale=cs&purchase_id=p-1',
    })
    assert.equal(valid.statusCode, 503)
    const legacy = await app.inject({
      method: 'GET', url: '/api/v1/billing-platform/billing/credits/purchase-status?purchase_id=p-1',
    })
    assert.equal(legacy.statusCode, 503, 'omitted locale defaults to the established English presentation')
  } finally {
    await app.close()
  }
})

test('funding mutations defer manager authority to UOA', async () => {
  const app = makeApp('member')
  try {
    for (const request of [
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/credits/top-ups/offer-example?locale=en-GB',
      },
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/credits/auto-top-up/options/option-example/setup?locale=en-GB',
      },
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/credits/auto-top-up/disable?locale=en-GB',
      },
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/recurring-addons/offers/privacy/subscribe?locale=en-GB',
      },
    ]) {
      const response = await app.inject(request)
      assert.equal(response.statusCode, 503, request.url)
    }
  } finally {
    await app.close()
  }
})

test('billing manager request accepts no client-supplied recipient or billing subject', async () => {
  const app = makeApp('member')
  try {
    const forged = await app.inject({
      method: 'POST',
      url: '/api/v1/billing-platform/billing/credits/funding-request?locale=cs',
      payload: { recipient_user_ids: ['forged-manager'], user_id: 'other-user' },
    })
    assert.equal(forged.statusCode, 400)
    const unsupportedLocale = await app.inject({
      method: 'POST',
      url: '/api/v1/billing-platform/billing/credits/funding-request?locale=cs-CZ',
    })
    assert.equal(unsupportedLocale.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('browser cannot submit a funding action body or billing subject', async () => {
  const app = makeApp('owner')
  try {
    const topUp = await app.inject({
      method: 'POST',
      payload: { offer_id: 'other', organisation_id: 'other-org' },
      url: '/api/v1/billing-platform/billing/credits/top-ups/offer-example',
    })
    assert.equal(topUp.statusCode, 400)

    const cancellation = await app.inject({
      method: 'POST',
      payload: {
        choice: 'cancel_addon',
        idempotency_key: 'i'.repeat(32),
        preview_token: 'p'.repeat(48),
        subscription_id: 'forged-subscription',
      },
      url: '/api/v1/billing-platform/billing/recurring-addons/cancellation/confirm',
    })
    assert.equal(cancellation.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('a listed open-cycle preview ID reaches billing authority without admitting arbitrary IDs', async () => {
  const app = makeApp('owner')
  try {
    const preview = await app.inject({ method: 'GET',
      url: '/api/v1/billing-platform/billing/cycles/detail?cycle_id=preview%3A2026-10%3Ateam' })
    assert.notEqual(preview.statusCode, 400)
    const forged = await app.inject({ method: 'GET',
      url: '/api/v1/billing-platform/billing/cycles/detail?cycle_id=preview%3A2026-13%3Ateam' })
    assert.equal(forged.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('invoice routes accept a bounded legal credit-note ID and reject caller-supplied authority', async () => {
  const app = makeApp('owner')
  try {
    const detail = await app.inject({ method: 'GET',
      url: '/api/v1/billing-platform/billing/invoices/detail?invoice_id=credit_note%3Aactual-id&charge_month=2026-10' })
    assert.notEqual(detail.statusCode, 400)
    for (const url of [
      '/api/v1/billing-platform/billing/invoices?charge_month=2026-10&organisation_id=other',
      '/api/v1/billing-platform/billing/invoices/detail?invoice_id=../../other',
    ]) {
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 400, url)
    }
    const download = await app.inject({ method: 'POST',
      url: '/api/v1/billing-platform/billing/invoices/download',
      payload: { invoice_id: 'credit_note:actual-id', document_id: 'document_1',
        path: 'https://other.example/invoice.pdf' } })
    assert.equal(download.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('the credit-budget relay never writes a rule that stops paid work', async () => {
  const app = makeApp('owner')
  try {
    for (const mode of ['enforce', 'degrade']) {
      const response = await app.inject({ method: 'PUT', url: '/api/v1/billing-platform/billing/credit-budgets', payload: {
        scope_type: 'team', period: 'monthly', mode, limit_credits: '10',
        warn_threshold_percent: 80, degrade_model: null, degrade_provider: null,
      } })
      assert.equal(response.statusCode, 400, mode)
    }
    // A cap no longer holds a run, so there is no held-run list to retry from.
    const retry = await app.inject({ method: 'POST', payload: {},
      url: '/api/v1/billing-platform/billing/credit-budgets/held-runs/00000000-0000-4000-8000-000000000001/retry' })
    assert.equal(retry.statusCode, 404)
  } finally {
    await app.close()
  }
})

test('funding mutations defer manager authority to UOA', async () => {
  const app = makeApp('member')
  try {
    for (const request of [
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/credits/top-ups/offer-example?locale=en-GB',
      },
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/credits/auto-top-up/options/option-example/setup?locale=en-GB',
      },
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/credits/auto-top-up/disable?locale=en-GB',
      },
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/recurring-addons/offers/privacy/subscribe?locale=en-GB',
      },
    ]) {
      const response = await app.inject(request)
      assert.equal(response.statusCode, 503, request.url)
    }
  } finally {
    await app.close()
  }
})

test('billing manager request accepts no client-supplied recipient or billing subject', async () => {
  const app = makeApp('member')
  try {
    const forged = await app.inject({
      method: 'POST',
      url: '/api/v1/billing-platform/billing/credits/funding-request?locale=cs',
      payload: { recipient_user_ids: ['forged-manager'], user_id: 'other-user' },
    })
    assert.equal(forged.statusCode, 400)
    const unsupportedLocale = await app.inject({
      method: 'POST',
      url: '/api/v1/billing-platform/billing/credits/funding-request?locale=cs-CZ',
    })
    assert.equal(unsupportedLocale.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('browser cannot submit a funding action body or billing subject', async () => {
  const app = makeApp('owner')
  try {
    const topUp = await app.inject({
      method: 'POST',
      payload: { offer_id: 'other', organisation_id: 'other-org' },
      url: '/api/v1/billing-platform/billing/credits/top-ups/offer-example',
    })
    assert.equal(topUp.statusCode, 400)

    const cancellation = await app.inject({
      method: 'POST',
      payload: {
        choice: 'cancel_addon',
        idempotency_key: 'i'.repeat(32),
        preview_token: 'p'.repeat(48),
        subscription_id: 'forged-subscription',
      },
      url: '/api/v1/billing-platform/billing/recurring-addons/cancellation/confirm',
    })
    assert.equal(cancellation.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('a listed open-cycle preview ID reaches billing authority without admitting arbitrary IDs', async () => {
  const app = makeApp('owner')
  try {
    const preview = await app.inject({ method: 'GET',
      url: '/api/v1/billing-platform/billing/cycles/detail?cycle_id=preview%3A2026-10%3Ateam' })
    assert.notEqual(preview.statusCode, 400)
    const forged = await app.inject({ method: 'GET',
      url: '/api/v1/billing-platform/billing/cycles/detail?cycle_id=preview%3A2026-13%3Ateam' })
    assert.equal(forged.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('invoice routes accept a bounded legal credit-note ID and reject caller-supplied authority', async () => {
  const app = makeApp('owner')
  try {
    const detail = await app.inject({ method: 'GET',
      url: '/api/v1/billing-platform/billing/invoices/detail?invoice_id=credit_note%3Aactual-id&charge_month=2026-10' })
    assert.notEqual(detail.statusCode, 400)
    for (const url of [
      '/api/v1/billing-platform/billing/invoices?charge_month=2026-10&organisation_id=other',
      '/api/v1/billing-platform/billing/invoices/detail?invoice_id=../../other',
    ]) {
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 400, url)
    }
    const download = await app.inject({ method: 'POST',
      url: '/api/v1/billing-platform/billing/invoices/download',
      payload: { invoice_id: 'credit_note:actual-id', document_id: 'document_1',
        path: 'https://other.example/invoice.pdf' } })
    assert.equal(download.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('funding mutations defer manager authority to UOA', async () => {
  const app = makeApp('member')
  try {
    for (const request of [
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/credits/top-ups/offer-example',
      },
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/credits/auto-top-up/options/option-example/setup',
      },
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/credits/auto-top-up/disable',
      },
      {
        method: 'POST' as const,
        url: '/api/v1/billing-platform/billing/recurring-addons/offers/privacy/subscribe',
      },
    ]) {
      const response = await app.inject(request)
      assert.equal(response.statusCode, 503, request.url)
    }
  } finally {
    await app.close()
  }
})

test('browser cannot submit a funding action body or billing subject', async () => {
  const app = makeApp('owner')
  try {
    const topUp = await app.inject({
      method: 'POST',
      payload: { offer_id: 'other', organisation_id: 'other-org' },
      url: '/api/v1/billing-platform/billing/credits/top-ups/offer-example',
    })
    assert.equal(topUp.statusCode, 400)

    const cancellation = await app.inject({
      method: 'POST',
      payload: {
        choice: 'cancel_addon',
        idempotency_key: 'i'.repeat(32),
        preview_token: 'p'.repeat(48),
        subscription_id: 'forged-subscription',
      },
      url: '/api/v1/billing-platform/billing/recurring-addons/cancellation/confirm',
    })
    assert.equal(cancellation.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('cycle and invoice reads accept a supported locale and refuse ambiguous presentation inputs', async () => {
  const app = makeApp('owner')
  try {
    for (const path of ['/api/v1/billing-platform/billing/cycles', '/api/v1/billing-platform/billing/cycles/detail?cycle_id=cycle-1',
      '/api/v1/billing-platform/billing/invoices?charge_month=2026-10',
      '/api/v1/billing-platform/billing/invoices/detail?invoice_id=invoice-1']) {
      const separator = path.includes('?') ? '&' : '?'
      for (const query of ['locale=xx', 'locale=cs&locale=de', 'locale=cs&extra=1']) {
        const response = await app.inject({ method: 'GET', url: `${path}${separator}${query}` })
        assert.equal(response.statusCode, 400)
      }
      const valid = await app.inject({ method: 'GET', url: `${path}${separator}locale=cs` })
      assert.equal(valid.statusCode, 503, 'supported locale reaches the unconfigured billing service')
    }
  } finally {
    await app.close()
  }
})
