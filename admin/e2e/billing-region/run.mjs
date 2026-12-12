import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

// Admin › Credits and billing › Billing region against a mocked API: unset → one press of "Bill in euros (EUR)" →
// set, the section gone and the currency beside the balance; and the person who cannot choose. Nothing reaches
// UOA.
const proofDir = process.env.NESSIE_BILLING_REGION_PROOF_DIR ?? join(homedir(), '.nessie/testing/billing-region')
const packageRoot = new URL('../../../packages/billing-statement-protocol/', import.meta.url)
const creditsFixture = JSON.parse(await readFile(new URL('fixtures/billing-credits-v1.example.json', packageRoot)))
const addonsFixture = JSON.parse(await readFile(new URL('fixtures/billing-recurring-addons-v1.example.json', packageRoot)))
const credits = { ...creditsFixture, storefront: { ...creditsFixture.storefront, identifier: 'nessie' },
  subject: { ...creditsFixture.subject, user_id: ids.user, organisation_id: ids.org, team_id: ids.team } }
const unset = (canSet) => ({ region: null, currency: null, suggested_region: 'UK', suggested_currency: 'GBP',
  suggested_from: 'billing_country', can_set: canSet })

const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  await mkdir(proofDir, { recursive: true })
  for (const viewport of [{ name: 'desktop', width: 1280, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
    for (const manager of [true, false]) {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale: 'en-GB' })
      await context.addInitScript(() => { window.localStorage.setItem('nessie.admin.token', 'region-fixture') })
      const shell = createSidebarMenuFixtures()
      let region = unset(manager)
      const posted = []
      await context.route('**/api/**', async (route) => {
        const url = new URL(route.request().url())
        const path = url.pathname
        if (path === '/api/v1/billing-platform/billing/capability') return route.fulfill({ json: { data: {
          canManageBilling: manager, canReadTeamUsage: false, canReadStatement: false,
          scope: { organisationId: ids.org, teamId: ids.team, tokenVersion: 7, userId: ids.user },
        } } })
        if (path === '/api/v1/billing-platform/billing/credits') return route.fulfill({ json: { data: credits } })
        if (path === '/api/v1/billing-platform/billing/recurring-addons') return route.fulfill({ json: { data: addonsFixture.recurring_addons } })
        if (path === '/api/v1/billing-platform/billing/region' && route.request().method() === 'POST') {
          const body = route.request().postDataJSON()
          posted.push(body)
          if (!manager) return route.fulfill({ status: 403, json: { error: { code: 'BILLING_ORG_MANAGER_REQUIRED',
            message: 'refused' } } })
          region = { ...region, region: body.region, currency: { UK: 'GBP', US: 'USD', EUROPE: 'EUR' }[body.region],
            can_set: false }
          return route.fulfill({ json: { data: region } })
        }
        if (path === '/api/v1/billing-platform/billing/region') return route.fulfill({ json: { data: region } })
        return shell.respond(route)
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.stack ?? String(error)))
      const shot = (name) => page.screenshot({ path: resolve(proofDir, `${viewport.name}-${name}.png`), fullPage: true })
      try {
        // A fresh Vite transforms every module on the first load; on a busy machine that outlasts 30 s.
        await page.goto(`${ADMIN_URL}/admin/billing`, { timeout: 300_000 })
        await page.getByRole('heading', { name: 'Billing region' }).waitFor({ timeout: 60_000 })
        if (!manager) {
          await page.getByText('An organisation owner or admin chooses the billing region.', { exact: true }).waitFor()
          assert.equal(await page.getByRole('button', { name: /^Bill in / }).count(), 0)
          await page.getByRole('heading', { name: 'Billing region' }).scrollIntoViewIfNeeded()
          await shot('member')
        } else {
          const pounds = page.getByRole('button', { name: 'Bill in pounds (GBP)', exact: true })
          assert.match(await pounds.getAttribute('class'), /admin-button-primary/, 'The suggested region leads')
          await page.getByText('This can’t be changed later.', { exact: true }).waitFor()
          await page.getByText('Credits, phone numbers and texts are charged in this currency.', { exact: true })
            .waitFor()
          assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).count(), 0, 'No Save')
          await pounds.scrollIntoViewIfNeeded()
          await shot('unset')
          await page.getByRole('button', { name: 'Bill in euros (EUR)', exact: true }).click()
          // One press sets it: no confirmation, the section goes, and the currency sits beside the balance.
          await page.getByTestId('billing-region-currency').getByText('Billed in EUR', { exact: true }).waitFor()
          assert.deepEqual(posted, [{ region: 'EUROPE' }])
          assert.equal(await page.getByRole('dialog').count(), 0, 'No confirmation dialog')
          assert.equal(await page.getByRole('heading', { name: 'Billing region' }).count(), 0, 'No permanent section')
          assert.equal(await page.getByRole('button', { name: /^Bill in / }).count(), 0, 'No edit control')
          await shot('set')
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        assert.deepEqual(errors, [])
        console.log(`PASS ${viewport.name} ${manager ? 'owner chooses once' : 'member is told who chooses'}`)
      } catch (error) {
        await writeFile(resolve(proofDir, `${viewport.name}-${manager}-diagnostic.txt`),
          `${page.url()}\n${await page.locator('body').innerText()}\n${errors.join('\n')}`)
        throw error
      } finally { await context.close() }
    }
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
