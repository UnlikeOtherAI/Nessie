import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { enforceHostedBillingPolicy } from '../billing-cycles/hosted-policy.mjs'
import { organisationOverview, organisationAddons } from './fixtures.mjs'
import { captureBillingState, respondBillingShell } from './shell.mjs'

/** Choosing the region must refresh the current financial offers without navigation. */
export const verifyRegionRecovery = async ({ browser, device, width, output, credits, statement, subject }) => {
  const context = await browser.newContext({ viewport: { width, height: device === 'phone' ? 844 : 900 },
    hasTouch: width < 500, locale: 'en-GB' })
  let chosen = false, overviewReads = 0, addonReads = 0
  const choices = []
  try {
    await enforceHostedBillingPolicy(context, ADMIN_URL)
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'organisation-region-fixture')
      localStorage.setItem('nessie.language', 'en-GB')
    })
    const shell = createSidebarMenuFixtures({ session: me => ({ ...me,
      auth: { ...me.auth, providerType: 'uoa', providerId: 'fixture-uoa' },
      user: { ...me.user, roleIds: ['member'], preferences: { ...me.user.preferences, theme: 'daylight' } },
    }) })
    await context.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname
      const json = data => route.fulfill({ json: { data } })
      if (path === '/api/v1/billing-platform/billing/capability') return json({ canManageBilling: true,
        canReadTeamUsage: false, canReadStatement: true,
        scope: { organisationId: ids.org, teamId: ids.team, userId: ids.user, tokenVersion: 7 } })
      if (path === '/api/v1/billing-platform/billing/region') {
        if (request.method() === 'POST') {
          choices.push(request.postDataJSON())
          assert.deepEqual(request.postDataJSON(), { region: 'US' })
          chosen = true
        }
        return json({ region: chosen ? 'US' : null, currency: chosen ? 'USD' : null, can_set: !chosen,
          suggested_region: null, suggested_currency: null, suggested_from: null })
      }
      if (path === '/api/v1/billing-platform/billing/overview') {
        overviewReads++
        const data = organisationOverview({ credits, statement, subject })
        if (!chosen) data.sections.funding = { state: 'pending_reconciliation', code: 'BILLING_REGION_REQUIRED',
          message: 'Choose the organisation billing region to continue.' }
        return json(data)
      }
      if (path === '/api/v1/billing-platform/billing/recurring-addons') {
        addonReads++
        return json(organisationAddons(subject, 'sandbox', 'region-displayed-context', true).recurring_addons)
      }
      return respondBillingShell(route, shell)
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${ADMIN_URL}/admin/billing`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Choose the organisation billing region to continue.', { exact: true }).waitFor()
    await page.getByTestId('uoa-billing-recurring-addons').getByText('Private research', { exact: true }).waitFor()
    const initialOverview = overviewReads, initialAddons = addonReads
    const choose = page.getByRole('button', { name: 'Bill in US dollars (USD)', exact: true })
    await captureBillingState(page, resolve(output, `${device}-region-unset.png`), choose)
    await choose.click()
    const buy = page.getByRole('button', { name: 'Buy credits', exact: true })
    await buy.waitFor()
    assert.equal(await buy.isEnabled(), true)
    await page.getByTestId('billing-region').getByText(/USD/).waitFor()
    assert.equal(await choose.count(), 0)
    assert.equal(await page.getByText('Choose the organisation billing region to continue.', { exact: true }).count(), 0)
    assert.ok(overviewReads > initialOverview, 'the region choice refreshes the organisation overview')
    assert.ok(addonReads > initialAddons, 'same-scope add-on offers refresh too')
    assert.deepEqual(choices, [{ region: 'US' }])
    await captureBillingState(page, resolve(output, `${device}-region-set.png`), buy)
    assert.deepEqual(errors, [])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    return [{ device, scenario: 'region-choice-refreshes-financial-offers', passed: true }]
  } finally { await context.close() }
}
