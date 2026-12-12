import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { enforceHostedBillingPolicy } from '../billing-cycles/hosted-policy.mjs'
import { organisationOverview, organisationAddons } from './fixtures.mjs'
import { respondBillingShell } from './shell.mjs'

export const verifyAuthorityRecovery = async ({ browser, device, width, output, credits, statement, subject }) => {
  const results = []
  for (const scenario of ['authority-refresh', 'addon-mode-mismatch']) {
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
        user: { ...account.user, roleIds: ['member'], preferences: { ...account.user.preferences, theme: 'daylight' } },
      }) })
      let manager = scenario === 'addon-mode-mismatch'
      let capabilityReads = 0
      const reads = []
      const overview = organisationOverview({ credits, statement, subject, billingContext: 'visible-mode-binding' })
      const addon = organisationAddons(subject, 'live', 'opposing-mode-binding', true)
      await context.route('**/api/**', async (route) => {
        const url = new URL(route.request().url())
        const path = url.pathname
        const json = (data) => route.fulfill({ json: { data } })
        if (path === '/api/v1/billing-platform/billing/capability') {
          capabilityReads += 1
          return json({ canManageBilling: manager, canReadTeamUsage: false, canReadStatement: manager,
            scope: { organisationId: ids.org, teamId: ids.team, userId: ids.user, tokenVersion: 7 } })
        }
        if (path.startsWith('/api/v1/billing-platform/billing/')) reads.push(path)
        if (path === '/api/v1/billing-platform/billing/overview') return manager ? json(overview)
          : route.fulfill({ status: 403, json: { error: { code: 'UOA_BILLING_FORBIDDEN', message: 'Manager required.' } } })
        if (path === '/api/v1/billing-platform/billing/recurring-addons') {
          assert.equal(url.searchParams.get('billing_mode'), overview.financial_scope.mode)
          assert.equal(url.searchParams.get('billing_epoch'), overview.financial_scope.epoch)
          assert.equal(url.searchParams.get('billing_revision'), String(overview.financial_scope.revision))
          assert.equal(url.searchParams.get('billing_organisation_id'), subject.organisation_id)
          return json(scenario === 'addon-mode-mismatch' ? addon.recurring_addons
            : organisationAddons(subject, overview.financial_scope.mode, 'current-binding').recurring_addons)
        }
        if (path === '/api/v1/billing-platform/billing/region') return json({ region: 'US', currency: 'USD', can_set: false,
          suggested_region: null, suggested_currency: null, suggested_from: null })
        return respondBillingShell(route, shell)
      })
      const page = await context.newPage()
      if (scenario === 'authority-refresh') await page.clock.install()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${ADMIN_URL}/admin/billing`, { waitUntil: 'domcontentloaded' })
      const refusal = () => page.getByText('Only organisation owners and admins can view organisation billing.', { exact: true })
      if (scenario === 'authority-refresh') {
        await refusal().waitFor()
        assert.deepEqual(reads, [], 'a successful member capability never admits finance reads')
        const before = capabilityReads
        manager = true
        await page.clock.fastForward(61_000)
        try { await page.getByTestId('remaining-credits').waitFor() }
        catch (error) {
          await writeFile(resolve(output, `${device}-authority-refresh-failed.json`), JSON.stringify({
            capabilityReads, reads, body: await page.locator('body').innerText(),
          }, null, 2))
          throw error
        }
        assert.ok(capabilityReads > before, 'a successful member verdict refreshes without a focus event')
        manager = false
        await page.clock.fastForward(61_000)
        await refusal().waitFor()
        assert.equal(await page.getByTestId('remaining-credits').count(), 0, 'demotion removes cached financial output')
        assert.equal(await page.getByRole('button', { name: 'Buy credits', exact: true }).count(), 0)
      } else {
        await page.getByTestId('remaining-credits').waitFor()
        const panel = page.getByTestId('uoa-billing-recurring-addons')
        await panel.getByRole('button', { name: 'Retry', exact: true }).waitFor()
        assert.equal(await panel.getByRole('button', { name: /Subscribe|Cancel/u }).count(), 0,
          'opposing-mode controls never appear beneath the displayed billing label')
        assert.match(await page.getByTestId('billing-mode').innerText(), /Sandbox/u)
        assert.ok(await page.getByRole('button', { name: 'Buy credits', exact: true }).isVisible())
        await panel.scrollIntoViewIfNeeded()
        await page.screenshot({ path: resolve(output, `${device}-${scenario}.png`), fullPage: true })
      }
      assert.deepEqual(errors, [])
      results.push({ device, scenario, capabilityReads, reads })
    } finally { await context.close() }
  }
  return results
}
