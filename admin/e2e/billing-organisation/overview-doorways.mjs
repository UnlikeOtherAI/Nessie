import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { enforceHostedBillingPolicy } from '../billing-cycles/hosted-policy.mjs'
import { organisationOverview, organisationAddons } from './fixtures.mjs'
import { captureBillingState, respondBillingShell } from './shell.mjs'

/** The organisation overview points to the same billing home without deriving financial alerts. */
export const verifyOverviewDoorways = async ({ browser, device, width, output, credits, statement, subject }) => {
  const results = []
  for (const scenario of ['exhausted', 'attention-unavailable', 'billing-refused', 'capability-unavailable']) {
    const context = await browser.newContext({ viewport: { width, height: device === 'phone' ? 844 : 900 },
      hasTouch: width < 500, locale: 'en-GB' })
    try {
      await enforceHostedBillingPolicy(context, ADMIN_URL)
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'organisation-billing-fixture')
        localStorage.setItem('nessie.language', 'en-GB')
      })
      const shell = createSidebarMenuFixtures({ session: (me) => ({ ...me,
        auth: { ...me.auth, providerType: 'uoa', providerId: 'fixture-uoa' },
        user: { ...me.user, roleIds: ['owner'], preferences: { ...me.user.preferences, theme: 'daylight' } },
      }) })
      const overview = organisationOverview({ credits, statement, subject })
      overview.sections.attention = scenario === 'attention-unavailable'
        ? { state: 'unavailable', code: 'BILLING_ATTENTION_UNAVAILABLE', message: 'Payment notifications could not be checked.' }
        : { state: 'confirmed', message: 'Payment notifications checked.',
          data: scenario === 'exhausted' ? [{ event_key: 'org-credits-exhausted', kind: 'credits_exhausted' }] : [] }
      const manager = scenario !== 'billing-refused'
      const financialReads = []
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        const json = (data) => route.fulfill({ json: { data } })
        if (path === '/api/v1/identity/organizations/current') return json({ id: ids.org, name: 'Acme',
          administration: { status: 'allowed' }, role: 'owner', logoAttachmentId: null, theme: null })
        if (path === '/api/v1/billing-platform/admin/overview') return json({ items: [], unavailable: [] })
        if (path === '/api/v1/billing-platform/billing/capability') return scenario === 'capability-unavailable'
          ? route.fulfill({ status: 503, json: { error: { code: 'UOA_BILLING_UPSTREAM_REJECTED' } } })
          : json({ canManageBilling: manager, canReadTeamUsage: false, canReadStatement: manager,
            scope: { organisationId: ids.org, teamId: ids.team, userId: ids.user, tokenVersion: 7 } })
        if (path.startsWith('/api/v1/billing-platform/billing/')) financialReads.push(path)
        if (path === '/api/v1/billing-platform/billing/overview') return json(overview)
        if (path === '/api/v1/billing-platform/billing/recurring-addons') return json(
          organisationAddons(subject, overview.financial_scope.mode, 'overview-doorway').recurring_addons)
        if (path === '/api/v1/billing-platform/billing/region') return json({ region: 'US', currency: 'USD', can_set: false,
          suggested_region: null, suggested_currency: null, suggested_from: null })
        assert.ok(!['/api/v1/billing-platform/billing/credits', '/api/v1/billing-platform/billing/statement'].includes(path), 'no retired finance read')
        return respondBillingShell(route, shell)
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${ADMIN_URL}/admin/overview`, { waitUntil: 'domcontentloaded' })
      if (scenario === 'exhausted') {
        const doorway = page.getByText('Credits have run out', { exact: true })
        await doorway.waitFor()
        await doorway.click()
        await page.getByTestId('remaining-credits').waitFor()
      } else if (scenario === 'billing-refused') {
        await page.getByText('Nothing needs a decision', { exact: true }).waitFor()
        assert.deepEqual(financialReads, [], 'local ownership cannot override the UOA manager refusal')
        assert.equal(await page.locator('[data-overview-item="credits"]').count(), 0)
      } else {
        const message = scenario === 'attention-unavailable' ? 'Payment notifications could not be checked.'
          : 'Billing notifications could not be checked. Open billing to review the current balance and payment options.'
        await page.getByText(message, { exact: true }).waitFor()
        assert.equal(await page.getByText('Nothing needs a decision', { exact: true }).count(), 0)
        const doorway = page.getByRole('button', { name: 'Credits and billing', exact: true })
        await captureBillingState(page, resolve(output, `${device}-admin-overview-${scenario}.png`), doorway)
        await doorway.click()
        await page.waitForURL(/\/admin\/billing$/u)
        if (scenario === 'capability-unavailable') assert.deepEqual(financialReads, [])
        else await page.getByTestId('remaining-credits').waitFor()
      }
      assert.deepEqual(errors, [])
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      results.push({ device, scenario: `admin-overview-${scenario}`, financialReads })
    } finally { await context.close() }
  }
  return results
}
