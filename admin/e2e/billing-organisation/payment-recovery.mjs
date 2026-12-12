import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { enforceHostedBillingPolicy } from '../billing-cycles/hosted-policy.mjs'
import { organisationOverview, organisationAddons, disableAutomaticTopUpFixture } from './fixtures.mjs'
import { respondBillingShell, captureBillingState } from './shell.mjs'

/** Real routed controls with synthetic payment boundaries; no Stripe operation. */
export const verifyPaymentRecovery = async ({ browser, device, width, output, credits, statement, subject }) => {
  const results = []
  const actions = JSON.parse(await readFile(new URL(
    '../../../packages/billing-statement-protocol/fixtures/billing-consumer-actions-v1.example.json', import.meta.url)))
  for (const scenario of ['stale-buy', 'stale-automatic', 'automatic-update', 'automatic-denied',
    'automatic-no-offers', 'portal', 'cancellation-refused']) {
    const context = await browser.newContext({ viewport: { width, height: device === 'phone' ? 844 : 900 },
      hasTouch: width < 500, locale: 'en-GB' })
    try {
      await enforceHostedBillingPolicy(context, ADMIN_URL)
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'organisation-billing-fixture')
        localStorage.setItem('nessie.language', 'en-GB')
      })
      const shell = createSidebarMenuFixtures({ session: (account) => ({ ...account,
        auth: { ...account.auth, providerType: 'uoa', providerId: 'fixture-uoa' },
        uoaTeams: [{ organizationId: ids.org, teamId: ids.team, label: 'Delivery', active: true }],
        user: { ...account.user, preferences: { ...account.user.preferences, theme: 'daylight' } },
      }) })
      const oldToken = 'original-visible-token'
      const freshToken = 'refreshed-visible-token'
      let token = oldToken
      let rejected = false
      let disabled = false
      const writes = []
      const errors = []
      await context.route('https://billing.stripe.com/**', (route) => route.fulfill({
        contentType: 'text/html', body: '<h1>Synthetic customer portal</h1>',
      }))
      await context.route('https://checkout.stripe.com/**', (route) => route.fulfill({
        contentType: 'text/html', body: '<h1>Synthetic checkout</h1>',
      }))
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        const json = (data) => route.fulfill({ json: { data } })
        if (path === '/api/v1/billing-platform/billing/capability') return json({ canManageBilling: true,
          canReadTeamUsage: false, canReadStatement: true,
          scope: { organisationId: ids.org, teamId: ids.team, userId: ids.user, tokenVersion: 7 } })
        if (path === '/api/v1/billing-platform/billing/recurring-addons') return json(organisationAddons(subject, 'sandbox', token).recurring_addons)
        if (path === '/api/v1/billing-platform/billing/overview') {
          const overview = organisationOverview({ credits, statement, subject, billingContext: token })
          if (scenario === 'stale-automatic') disableAutomaticTopUpFixture(overview.sections.funding.data.automatic_top_up)
          if (scenario === 'automatic-denied') overview.sections.funding.data.capabilities.can_manage_automatic_top_up = false
          if (scenario === 'automatic-no-offers') {
            const funding = overview.sections.funding.data
            if (disabled) disableAutomaticTopUpFixture(funding.automatic_top_up)
            funding.collection.stripe_collection_enabled = false
            funding.capabilities = { can_top_up: false, can_manage_automatic_top_up: !disabled }
            funding.funding_policy.offers = []
            funding.automatic_top_up.options = []
            funding.automatic_top_up.description = 'New payment options are unavailable. You can still turn off automatic top-up.'
          }
          for (const action of overview.sections.subscription.data.actions) {
            Object.assign(action, { enabled: true, disabled_reason: null })
          }
          return json(overview)
        }
        if (path === '/api/v1/billing-platform/billing/region') return json({ region: 'US', currency: 'USD', can_set: false,
          suggested_region: null, suggested_currency: null, suggested_from: null })
        if (path.startsWith('/api/v1/billing-platform/billing/credits/auto-top-up/options/') && path.endsWith('/select')) {
          writes.push({ path, body: route.request().postDataJSON() })
          return route.fulfill({ status: 204, body: '' })
        }
        if (path === '/api/v1/billing-platform/billing/credits/auto-top-up/disable') {
          writes.push({ path, body: route.request().postDataJSON() })
          disabled = true
          return route.fulfill({ status: 204, body: '' })
        }
        if (path === '/api/v1/billing-platform/billing/actions/portal') {
          writes.push({ path, body: route.request().postDataJSON() })
          return json({ redirect_url: 'https://billing.stripe.com/p/session/fixture' })
        }
        if (path === '/api/v1/billing-platform/billing/cancellation/preview') {
          writes.push({ path, body: route.request().postDataJSON() })
          return json(actions.cancellation_preview)
        }
        if (path === '/api/v1/billing-platform/billing/cancellation/confirm') {
          writes.push({ path, body: route.request().postDataJSON() })
          return route.fulfill({ status: 409, json: { error: { code: 'BILLING_CANCELLATION_STALE',
            message: 'This cancellation preview expired. Review it again.' } } })
        }
        if (path.startsWith('/api/v1/billing-platform/billing/credits/top-ups/')
          || (path.startsWith('/api/v1/billing-platform/billing/credits/auto-top-up/options/') && path.endsWith('/setup'))) {
          writes.push({ path, body: route.request().postDataJSON() })
          if (!rejected) {
            rejected = true
            return route.fulfill({ status: 409, json: { error: { code: 'BILLING_CONTEXT_STALE',
              message: 'Refresh billing details before trying this action again.' } } })
          }
          return json({ redirect_url: 'https://checkout.stripe.com/c/pay/refreshed' })
        }
        return respondBillingShell(route, shell)
      })
      const page = await context.newPage()
      page.on('pageerror', (error) => errors.push(error.message))
      await page.addInitScript(() => {
        window.addEventListener('unhandledrejection', (event) => {
          window.__billingUnhandled = String(event.reason)
        })
      })
      await page.goto(`${ADMIN_URL}/admin/billing`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('remaining-credits').waitFor()
      if (scenario.startsWith('stale-')) {
        const buy = scenario === 'stale-buy'
        const doorway = () => page.getByRole('button', { name: buy ? 'Buy credits' : 'Automatic top-up', exact: true })
        const submit = () => page.getByRole('dialog').getByRole('button', {
          name: buy ? /Buy .*credits/u : 'Set up automatic top-up', exact: !buy,
        })
        await doorway().click()
        await page.getByRole('dialog').waitFor()
        token = freshToken
        // Simulate returning to a visible tab: the ordinary foreground refresh
        // must not replace the offers/binding already displayed in this dialog.
        const refreshed = page.waitForResponse((response) => response.url().includes('/api/v1/billing-platform/billing/overview'))
        await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
        await refreshed
        await submit().click()
        const review = page.getByRole('button', { name: 'Review updated options', exact: true })
        await review.waitFor()
        assert.equal(writes.length, 1, 'a refused payment never retries automatically')
        assert.equal(writes[0].body.billing_context, oldToken, 'an open dialog retains its original displayed binding')
        assert.equal(await submit().isDisabled(), true)
        await page.screenshot({ path: resolve(output, `${device}-${scenario}.png`), fullPage: true })
        await review.click()
        assert.equal(await page.getByRole('dialog').count(), 0)
        await doorway().click()
        await submit().click()
        await page.getByRole('heading', { name: 'Synthetic checkout' }).waitFor()
        assert.equal(writes.length, 2)
        assert.equal(writes[1].body.billing_context, freshToken, 'a new deliberate choice uses the refreshed offer')
      } else if (scenario === 'automatic-denied') {
        assert.equal(await page.getByRole('button', { name: 'Automatic top-up', exact: true }).isDisabled(), true)
        assert.deepEqual(writes, [])
      } else if (scenario === 'automatic-no-offers') {
        assert.equal(await page.getByRole('button', { name: 'Buy credits', exact: true }).isDisabled(), true)
        await page.getByRole('button', { name: 'Automatic top-up', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByText('New payment options are unavailable. You can still turn off automatic top-up.', { exact: true }).waitFor()
        assert.equal(await dialog.getByRole('radio').count(), 0)
        await page.screenshot({ path: resolve(output, `${device}-${scenario}.png`), fullPage: true, animations: 'disabled' })
        await dialog.getByRole('button', { name: 'Turn off automatic top-up', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        await page.getByText('Automatic top-up is off', { exact: false }).waitFor()
        assert.deepEqual(writes, [{ path: '/api/v1/billing-platform/billing/credits/auto-top-up/disable', body: { billing_context: oldToken } }])
        assert.equal(new URL(page.url()).pathname, '/admin/billing', 'disable uses no hosted payment or quote')
      } else if (scenario === 'automatic-update') {
        await page.getByRole('button', { name: 'Automatic top-up', exact: true }).click()
        await captureBillingState(page, resolve(output, `${device}-automatic-update.png`))
        await page.getByRole('dialog').getByRole('button', { name: 'Use this automatic top-up option', exact: true }).click()
        await page.getByRole('dialog').waitFor({ state: 'hidden' })
        assert.equal(writes.length, 1)
        assert.equal(writes[0].body.billing_context, oldToken)
        assert.ok(writes[0].path.endsWith('/select'), 'an active arrangement updates without starting Checkout again')
      } else if (scenario === 'portal') {
        await page.getByTestId('uoa-billing-action-portal').click()
        await page.getByRole('heading', { name: 'Synthetic customer portal' }).waitFor()
        assert.equal(writes[0].body.billing_context, oldToken)
      } else {
        await page.getByTestId('uoa-billing-action-cancel').click()
        await page.getByRole('dialog').waitFor()
        await page.getByRole('radio').first().check()
        await page.getByTestId('uoa-cancellation-confirm').click()
        await page.getByRole('dialog').getByText('Something went wrong. Try again.', { exact: true }).waitFor()
        assert.equal(writes.length, 2)
        assert.equal(writes[0].body.billing_context, oldToken)
        assert.equal(writes[1].body.preview_token, actions.cancellation_preview.preview_token)
        assert.equal(await page.evaluate(() => window.__billingUnhandled), undefined)
        await page.getByRole('button', { name: 'Keep subscription', exact: true }).click()
        assert.equal(await page.getByRole('dialog').count(), 0)
      }
      assert.deepEqual(errors, [])
      results.push({ device, scenario, writes })
    } finally {
      await context.close()
    }
  }
  return results
}
