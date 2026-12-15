import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { organisationOverview, organisationAddons } from '../billing-organisation/fixtures.mjs'
import { respondBillingShell, captureBillingState } from '../billing-organisation/shell.mjs'

// Exercise the real billing pages when their prerequisite fails, including a
// retry while UOA is still down and recovery without a reload or a purchase.
const before = process.argv.includes('--before')
const output = process.env.BILLING_ACCESS_PROOF_DIR ?? join(homedir(), '.nessie/testing/billing-access')
await mkdir(output, { recursive: true })
const fixtureRoot = new URL('../../../packages/billing-statement-protocol/fixtures/', import.meta.url)
const source = JSON.parse(await readFile(new URL('billing-credits-v1.example.json', fixtureRoot)))
const credits = { ...source, storefront: { ...source.storefront, identifier: 'nessie' },
  subject: { user_id: ids.user, organisation_id: ids.org, team_id: ids.team } }
const statement = JSON.parse(await readFile(new URL('billing-statement-v2.example.json', fixtureRoot)))
const subject = { product: 'nessie', organisation_id: ids.org, team_id: ids.team, user_id: ids.user }
const overview = organisationOverview({ credits, statement, subject })
const addons = organisationAddons(subject, overview.financial_scope.mode, 'visible-options')
const scope = { organisationId: ids.org, teamId: ids.team, tokenVersion: 7, userId: ids.user }
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const viewport of [{ name: 'desktop', width: 1280, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
    for (const surface of [{ name: 'billing', path: '/admin/billing' }, { name: 'usage', path: '/settings/usage' }]) {
      const context = await browser.newContext({ viewport, locale: 'en-GB', hasTouch: viewport.width < 1024 })
      await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'billing-access-fixture'))
      const shell = createSidebarMenuFixtures()
      let unavailable = true
      let capabilityReads = 0
      let writes = 0
      const downstream = []
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        const json = (data) => route.fulfill({ json: { data } })
        if (path === '/api/v1/identity/themes') return json({ themes: [], organizationDefault: null, teamDefault: null,
          effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true })
        if (path.startsWith('/api/v1/billing-platform/billing/') && route.request().method() !== 'GET') writes += 1
        if (path === '/api/v1/billing-platform/billing/capability') {
          capabilityReads += 1
          return unavailable ? route.fulfill({ status: 503, json: { error: {
            code: 'UOA_BILLING_UPSTREAM_REJECTED', message: 'UnlikeOtherAI billing rejected the request with status 503.',
          } } }) : json({ canManageBilling: true, canReadTeamUsage: false, canReadStatement: true, scope })
        }
        if (path.startsWith('/api/v1/billing-platform/billing/')) downstream.push(path)
        if (path === '/api/v1/billing-platform/billing/overview') return json(overview)
        if (['/api/v1/billing-platform/billing/credits', '/api/v1/billing-platform/billing/statement'].includes(path)) throw new Error('Retired team billing request')
        if (path === '/api/v1/billing-platform/billing/recurring-addons') return json(addons.recurring_addons)
        if (path === '/api/v1/billing-platform/billing/region') return json({ region: null, currency: null,
          suggested_region: 'UK', suggested_currency: 'GBP', suggested_from: null, can_set: true })
        return respondBillingShell(route, shell)
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      try {
        await page.goto(`${ADMIN_URL}${surface.path}`, { timeout: 300_000 })
        const failure = page.getByText('We can’t check billing access right now.', { exact: false })
        if (before) await page.getByTestId('uoa-billing-checkout-return').waitFor()
        else await failure.waitFor()
        await captureBillingState(page, resolve(output, `${surface.name}-${viewport.name}-unavailable.png`))
        if (before) continue
        assert.equal(await page.getByTestId('uoa-billing-checkout-return').count(), 0,
          'an ordinary billing outage is not a payment return')
        assert.equal(await page.getByRole('heading', { name: 'Billing region', exact: true }).count(), 0,
          'dependent sections must wait for billing access')
        assert.deepEqual(downstream, [], 'no downstream request before the prerequisite succeeds')
        const readCount = capabilityReads
        await page.getByRole('button', { name: 'Retry', exact: true }).click()
        await failure.waitFor()
        assert.ok(capabilityReads > readCount, 'Retry must recheck the failed prerequisite')
        unavailable = false
        await page.getByRole('button', { name: 'Retry', exact: true }).click()
        await page.getByTestId('remaining-credits').waitFor()
        assert.equal(await failure.count(), 0)
        assert.equal(await page.getByTestId('uoa-billing-checkout-return').count(), 0)
        if (surface.name === 'billing') {
          await page.getByRole('button', { name: 'Bill in pounds (GBP)', exact: true }).waitFor()
        }
        await page.getByRole('button', { name: 'Buy credits', exact: true }).click()
        await page.getByRole('dialog').getByRole('radio').first().waitFor()
        await page.keyboard.press('Escape')
        assert.equal(writes, 0, 'loading, retrying and inspecting offers must never create a payment')
        assert.deepEqual(errors, [])
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        console.log(`PASS ${surface.name} ${viewport.name}: outage, failed retry, recovery and credit offers`)
      } catch (error) {
        console.error({ url: page.url(), errors, text: (await page.locator('body').innerText()).slice(0, 2000) })
        throw error
      } finally {
        await context.close()
      }
    }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
