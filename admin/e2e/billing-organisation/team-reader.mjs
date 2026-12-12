import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { enforceHostedBillingPolicy } from '../billing-cycles/hosted-policy.mjs'
import { captureBillingState, respondBillingShell } from './shell.mjs'

const fixture = JSON.parse(await readFile(new URL(
  '../../../packages/billing-statement-protocol/fixtures/billing-authority-v1.example.json', import.meta.url), 'utf8'))

export const verifyTeamReader = async ({ browser, device, width, output }) => {
  const results = []
  for (const scenario of ['confirmed', 'pending', 'unavailable', 'revoked', 'other-team']) {
    const context = await browser.newContext({ viewport: { width, height: device === 'phone' ? 844 : 900 },
      hasTouch: width < 500, locale: 'en-GB' })
    try {
      await enforceHostedBillingPolicy(context, ADMIN_URL)
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'team-reader-fixture')
        localStorage.setItem('nessie.language', 'en-GB')
      })
      const shell = createSidebarMenuFixtures({ session: (me) => ({ ...me,
        auth: { ...me.auth, providerType: 'uoa', providerId: 'fixture-uoa' },
        user: { ...me.user, roleIds: ['member'], preferences: { ...me.user.preferences, theme: 'daylight' } },
      }) })
      const data = structuredClone(fixture.team_overview)
      data.subject = { product: 'nessie', organisation_id: ids.org, team_id: ids.team, user_id: ids.user }
      data.team_scope = { kind: 'team', product: 'nessie', organisation_id: ids.org, team_id: ids.team }
      data.team = { id: ids.team, name: 'Delivery' }
      let allowed = scenario !== 'other-team'
      let unavailable = scenario === 'unavailable'
      let reads = 0
      const forbidden = []
      if (scenario === 'pending') data.sections.recorded_credit_usage = {
        state: 'pending_reconciliation', code: 'BILLING_TEAM_USAGE_PENDING',
        message: 'Recorded team usage is awaiting verification.',
      }
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        const json = (value) => route.fulfill({ json: { data: value } })
        if (path === '/api/v1/billing-platform/billing/capability') return json({ canManageBilling: false,
          canReadStatement: false, canReadTeamUsage: allowed,
          scope: { organisationId: ids.org, teamId: ids.team, userId: ids.user, tokenVersion: 7 } })
        if (path === '/api/v1/billing-platform/billing/team-overview') {
          assert.equal(route.request().method(), 'GET')
          reads++
          if (unavailable) return route.fulfill({ status: 503,
            json: { error: { code: 'UOA_BILLING_UPSTREAM_REJECTED', message: 'Temporarily unavailable.' } } })
          return json(data)
        }
        if (path.startsWith('/api/v1/billing-platform/billing/')) {
          forbidden.push(path)
          return route.fulfill({ status: 403, json: { error: { code: 'UOA_BILLING_FORBIDDEN' } } })
        }
        return respondBillingShell(route, shell)
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      if (scenario === 'revoked') await page.clock.install()
      // Start at the real Admin menu, then use its billing doorway.
      await page.goto(`${ADMIN_URL}/admin`, { waitUntil: 'domcontentloaded' })
      const doorway = page.getByRole('link', { name: 'Usage + Billing', exact: true }).filter({ visible: true })
      if (scenario === 'other-team') {
        await page.getByRole('link', { name: 'People', exact: true }).first().waitFor()
        assert.equal(await doorway.count(), 0)
        await page.goto(`${ADMIN_URL}/admin/billing`, { waitUntil: 'domcontentloaded' })
        await page.getByText('Only organisation owners and admins can view organisation billing.', { exact: true }).waitFor()
        assert.equal(reads, 0)
      } else {
        await doorway.first().click()
        await page.getByRole('heading', { name: 'Team usage', exact: true }).waitFor()
        if (scenario === 'unavailable') {
          await page.getByText('Team usage could not be loaded. Try again.', { exact: false }).waitFor()
          await captureBillingState(page, resolve(output, `${device}-team-reader-unavailable.png`))
          unavailable = false
          await page.getByRole('button', { name: 'Retry', exact: true }).click()
        }
        await page.getByTestId('team-usage-overview').waitFor()
        if (scenario === 'pending') {
          await page.getByText('Recorded team usage is awaiting verification.', { exact: true }).waitFor()
          assert.equal(await page.getByTestId('team-recorded-usage').count(), 0)
          assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 0)
        }
        assert.equal(await page.getByTestId('remaining-credits').count(), 0)
        assert.equal(await page.getByRole('button', { name: 'Buy credits', exact: true }).count(), 0)
        assert.equal(await page.getByTestId('uoa-billing-recurring-addons').count(), 0)
        const capturedState = scenario === 'unavailable' ? 'unavailable-recovered' : scenario
        await captureBillingState(page, resolve(output, `${device}-team-reader-${capturedState}.png`),
          page.getByTestId('team-usage-overview'))
        if (scenario === 'revoked') {
          allowed = false
          await page.clock.fastForward(61_000)
          await page.getByText('Only organisation owners and admins can view organisation billing.', { exact: true }).waitFor()
          assert.equal(await page.getByTestId('team-usage-overview').count(), 0)
        }
      }
      assert.deepEqual(forbidden, [], 'team reader performs no organisation financial requests')
      assert.deepEqual(errors, [])
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      results.push({ device, scenario: `team-reader-${scenario}`, reads, forbidden })
    } finally { await context.close() }
  }
  return results
}
