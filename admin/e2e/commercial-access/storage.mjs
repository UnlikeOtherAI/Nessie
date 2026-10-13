import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

const packageRoot = new URL('../../../packages/billing-statement-protocol/', import.meta.url)
const credits = JSON.parse(await readFile(new URL('fixtures/billing-credits-v1.example.json', packageRoot), 'utf8'))
credits.credit_balance = { ...credits.credit_balance, credits: '0', display: '0 credits',
  state: 'exhausted', description: 'No available paid inference credits.',
  usd_equivalent: { amount: '0', currency: 'USD', display: 'US$0.00' } }
const addons = JSON.parse(await readFile(new URL('fixtures/billing-recurring-addons-v1.example.json', packageRoot), 'utf8')).recurring_addons
const statement = JSON.parse(await readFile(new URL('fixtures/billing-statement-v2.example.json', packageRoot), 'utf8'))
const consent = 'I authorize automatic purchases of whole 1 TB storage blocks at the displayed monthly unit price, including immediate prorated expansions. This authorization is separate from inference credit top-ups.'
const seatConsent = 'Standard charges €2.99 per human each month, with automatic prorated seats. Inference uses separate prepaid USD credits with a 30% markup, effective next month. Storage and third-party services are separate.'
const subject = { product: 'nessie', organisation_id: ids.org, team_id: ids.team, user_id: ids.user }

const open = async (browser, width) => {
  const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/London', viewport: { width, height: 900 } })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'synthetic-company-storage')
    localStorage.setItem('nessie.language', 'en-GB')
    window.__nessieNativeShell = { connectorAuthorizationAcknowledgement: true, formFactor: 'phone', platform: 'ios' }
    window.__storageOpened = []
    window.ReactNativeWebView = { postMessage: raw => {
      const message = JSON.parse(raw)
      if (message.type !== 'nessie:connector-authorization') return
      window.__storageOpened.push(message)
      window.dispatchEvent(new CustomEvent('nessie:native-connector-authorization-result', {
        detail: { requestId: message.requestId, outcome: 'opened' },
      }))
    } }
  })
  const page = await context.newPage()
  await page.clock.install({ time: new Date('2026-10-13T12:00:00.000Z') })
  const state = { kind: 'setup', manager: true, creditsFailure: width === 390,
    setupRequests: [], recoveryRequests: [], seatRequests: [], seatPaid: false, hold: false, release: null }
  const baseline = createSidebarMenuFixtures()
  const errors = []
  const consoleErrors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  await context.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = data => route.fulfill({ json: { data } })
    if (path === '/api/billing/capability') return json({ canManageBilling: state.manager,
      canReadStatement: state.manager, scope: { organisationId: ids.org, teamId: ids.team, userId: ids.user, tokenVersion: 7 } })
    if (path === '/api/billing/credits') return state.creditsFailure
      ? route.fulfill({ status: 503, json: { error: { code: 'UOA_BILLING_UPSTREAM_REJECTED' } } }) : json(credits)
    if (path === '/api/billing/recurring-addons') return json(addons)
    if (path === '/api/billing/statement') return json(statement)
    if (path === '/api/billing/region') return json({ region: 'EUROPE', currency: 'EUR',
      suggested_region: null, suggested_currency: null, suggested_from: null, can_set: false })
    if (path === '/api/product-access') {
      const now = await page.evaluate(() => Date.now())
      return json({ availability: 'available', validUntil: new Date(now + 60_000).toISOString(),
        historyWindowDays: state.seatPaid ? null : 14,
        membership: 'admitted', uploads: 'allowed', canReadCommercialNotices: state.manager,
        storageCapacityBytes: '100000000', storageUsedBytes: '99999999', storageExpansionSetupRequired: true,
        databaseMeasuredAt: '2026-10-13T00:00:00.000Z' })
    }
    if (path === '/api/billing/seats') {
      const now = await page.evaluate(() => Date.now())
      if (!state.manager) return json({ schema_version: 1, product: 'nessie', organisation_id: ids.org,
        subject: { team_id: ids.team, user_id: ids.user }, can_manage: false })
      return json({ schema_version: 1, product: 'nessie', organisation_id: ids.org,
        subject: { team_id: ids.team, user_id: ids.user }, can_manage: true,
        state: state.seatPaid ? 'agreement_exists' : 'available', current_human_count: 3,
        agreements: state.seatPaid ? [{ id: 'agreement', policy: 'automatic', capacity: null,
          unit_amount_minor: '299', currency: 'EUR', effective_at: '2026-10-13T12:00:00.000Z', ends_at: null }] : [],
        usage: { currency: 'USD', payment_mode: 'prepaid', terms_collectible: false,
          effective_at: null, pending_effective_at: state.seatPaid ? '2026-11-01T00:00:00.000Z' : null },
        offers: state.seatPaid ? [] : [{ id: 'standard', name: 'Standard', unit_amount_minor: '299', currency: 'EUR',
          cadence: 'month', charge_basis: 'per_human', policy: 'automatic', timing: 'prorated', usage_currency: 'USD',
          usage_payment_mode: 'prepaid', usage_markup_bps: 3000, terms_version: 'company-standard-seat-v1',
          consent_text: seatConsent, action: { method: 'POST', path: '/billing/v1/seats/checkout',
            body: { ...subject, offer_id: 'standard', terms_version: 'company-standard-seat-v1', accepted: true } } }],
        observed_at: new Date(now).toISOString(), valid_until: new Date(now + 60_000).toISOString() })
    }
    if (path === '/api/billing/seats/checkout') {
      state.seatRequests.push(route.request().postDataJSON())
      return json({ schema_version: 1, product: 'nessie', organisation_id: ids.org, checkout_id: 'seat-checkout',
        state: 'open', url: 'https://checkout.stripe.com/c/pay/synthetic-standard', expires_at: '2026-10-14T12:00:00.000Z' })
    }
    if (path === '/api/billing/storage') {
      if (state.hold) await new Promise(done => { state.release = done })
      const now = await page.evaluate(() => Date.now())
      if (!state.manager) return json({ schema_version: 1, product: 'nessie', organisation_id: ids.org,
        subject: { team_id: ids.team, user_id: ids.user }, can_manage: false, setup: null })
      return json({ schema_version: 1, product: 'nessie', organisation_id: ids.org,
        subject: { team_id: ids.team, user_id: ids.user }, can_manage: true,
        state: state.kind === 'setup' ? 'setup_available' : state.kind === 'ready' ? 'ready' : 'recovery_required',
        setup: state.kind === 'setup' ? { unit_amount_minor: '999', currency: 'EUR', block_bytes: '1000000000000',
          cadence: 'month', current_cycle_proration_minor: '0', consent_text: consent,
          consent_version: 'company-storage-auto-expansion-v1', action: { method: 'POST', path: '/billing/v1/storage/mandate',
            body: { ...subject, catalog_id: 'synthetic-catalog', consent_version: 'company-storage-auto-expansion-v1', accepted: true } } } : null,
        mandate: state.kind === 'setup' ? null : { id: 'mandate', state: 'accepted' }, subscription: null,
        pending_expansion: state.kind === 'recovery' ? { id: 'expansion', state: 'payment_failed', required_blocks: 1,
          invoice_id: 'initial', invoice_url: null, invoice_amount_minor: '649', invoice_currency: 'EUR',
          grace_ends_at: '2026-10-14T12:00:00.000Z', recovery_action: { method: 'POST', path: '/billing/v1/storage/recover',
            body: { ...subject, expansion_id: 'expansion' } } } : null,
        payment_recoveries: state.kind === 'recovery' ? ['first', 'second'].map((id, index) => ({ incident_id: id,
          invoice_id: id, invoice_url: `https://invoice.stripe.com/i/synthetic-${id}`, invoice_amount_minor: index ? '1199' : '999',
          invoice_currency: 'EUR', grace_ends_at: '2026-10-14T12:00:00.000Z' })) : [],
        observed_at: new Date(now).toISOString(), valid_until: new Date(now + 60_000).toISOString() })
    }
    if (path === '/api/billing/storage/setup') {
      state.setupRequests.push(route.request().postDataJSON())
      state.kind = 'ready'
      return json({ schema_version: 1, product: 'nessie', organisation_id: ids.org, mandate_id: 'mandate',
        state: 'open', url: 'https://checkout.stripe.com/c/pay/synthetic-storage', expires_at: '2026-10-14T12:00:00.000Z' })
    }
    if (path === '/api/billing/storage/recover') {
      state.recoveryRequests.push(route.request().postDataJSON())
      return json({ schema_version: 1, product: 'nessie', organisation_id: ids.org,
        expansion_id: 'expansion', attempt_id: 'attempt', state: 'payment_pending' })
    }
    if (path.startsWith('/api/billing/')) return route.fulfill({ status: 503, json: { error: { code: 'SYNTHETIC_ONLY' } } })
    return baseline.respond(route)
  })
  await context.route('https://*.stripe.com/**', route => route.fulfill({
    contentType: 'text/html', body: '<main>Synthetic storage handoff. No payment.</main>' }))
  await page.goto(`${ADMIN_URL}/admin/billing`, { waitUntil: 'domcontentloaded' })
  return { context, page, state, errors, consoleErrors }
}

export const verifyStorageJourney = async (browser, output) => {
  for (const width of [1280, 390]) {
    const fixture = await open(browser, width)
    const { page, state } = fixture
    try {
      const seats = page.getByTestId('uoa-company-seats')
      if (width === 1280) await page.getByRole('button', { name: 'Buy credits', exact: true }).waitFor()
      await seats.getByText(seatConsent, { exact: true }).waitFor()
      assert.equal(await page.getByTestId('uoa-billing-plan-summary').count(), 0,
        'the company plan has one doorway, without a second legacy team upgrade beside it')
      await seats.getByText('Standard · €2.99 per person / month', { exact: true }).waitFor()
      const subscribe = seats.getByRole('button', { name: 'Continue with Standard', exact: true })
      assert.equal(await subscribe.isDisabled(), true)
      assert.equal(state.seatRequests.length, 0)
      await seats.getByRole('checkbox').check()
      await page.screenshot({ path: resolve(output, `standard-consent-${width}.png`), fullPage: true })
      await subscribe.click()
      await page.waitForFunction(() => window.__storageOpened.length === 1)
      assert.deepEqual(state.seatRequests, [{ offerId: 'standard', termsVersion: 'company-standard-seat-v1', accepted: true }])
      assert.equal(state.seatPaid, false, 'a hosted checkout URL is not confirmed payment')
      await seats.getByText(seatConsent, { exact: true }).waitFor()
      state.seatPaid = true
      await seats.getByRole('button', { name: 'Refresh', exact: true }).click()
      await seats.getByText('Plan takes effect on 13 Oct 2026, BST.', { exact: true }).waitFor()
      await seats.getByText('Paid inference terms in USD take effect on 1 Nov 2026, GMT.', { exact: true }).waitFor()
      await page.screenshot({ path: resolve(output, `standard-confirmed-${width}.png`), fullPage: true })
      const panel = page.getByTestId('uoa-company-storage')
      await panel.getByText(consent, { exact: true }).waitFor()
      await panel.getByText('€9.99 per TB / month', { exact: true }).waitFor()
      const setup = panel.getByRole('button', { name: 'Set up storage payment', exact: true })
      assert.equal(await setup.isDisabled(), true, 'storage mandate requires an explicit checked consent')
      assert.equal(state.setupRequests.length, 0, 'opening billing never authorizes a storage purchase')
      await panel.getByRole('checkbox').check()
      await page.screenshot({ path: resolve(output, `storage-consent-${width}.png`), fullPage: true })
      await setup.click()
      await page.waitForFunction(() => window.__storageOpened.length === 2)
      assert.deepEqual(state.setupRequests, [{ catalogId: 'synthetic-catalog', consentVersion: 'company-storage-auto-expansion-v1', accepted: true }])
      await panel.getByText('Storage payment is ready. Whole TB blocks are purchased automatically when needed.', { exact: true }).waitFor()
      state.kind = 'recovery'
      await panel.getByRole('button', { name: 'Refresh', exact: true }).click()
      await panel.getByText('Current invoice: €6.49', { exact: true }).waitFor()
      assert.equal(await panel.getByRole('button', { name: 'Continue invoice payment', exact: true }).count(), 2,
        'all unresolved invoices remain visible alongside the separate terminal expansion retry')
      await page.screenshot({ path: resolve(output, `storage-recovery-${width}.png`), fullPage: true })
      const recovered = page.waitForResponse(response => new URL(response.url()).pathname === '/api/billing/storage/recover')
      await panel.getByRole('button', { name: 'Retry storage payment', exact: true }).click()
      await recovered
      assert.deepEqual(state.recoveryRequests, [{ expansionId: 'expansion' }])
      await panel.getByRole('button', { name: 'Continue invoice payment', exact: true }).first().click()
      await page.waitForFunction(() => window.__storageOpened.length === 3)
      assert.ok(await panel.getByText('Current invoice: €6.49', { exact: true }).isVisible(),
        'opening payment or accepting a pending retry never fabricates restored access')
      state.manager = false
      await page.clock.runFor(60_001)
      await page.getByTestId('uoa-company-storage').waitFor({ state: 'hidden' })
      await page.getByTestId('uoa-company-seats').waitFor({ state: 'hidden' })
      assert.deepEqual(fixture.errors, [])
    } catch (error) {
      await page.screenshot({ path: resolve(output, `storage-failure-${width}.png`), fullPage: true })
      console.error({ errors: fixture.errors, consoleErrors: fixture.consoleErrors, screen: await page.locator('body').innerText() })
      throw error
    } finally {
      state.release?.()
      await fixture.context.close()
    }
  }
  console.log('Company seats and storage: exact consent, source price, confirmed seat reread, both invoices, terminal retry and manager privacy passed on desktop and phone.')
}
