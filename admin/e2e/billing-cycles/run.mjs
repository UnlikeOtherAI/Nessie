import { respondBillingShell, captureBillingState } from '../billing-organisation/shell.mjs'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { enforceHostedBillingPolicy } from './hosted-policy.mjs'
import { verifyDocumentRecovery } from './document-recovery.mjs'
import { organisationOverview } from '../billing-organisation/fixtures.mjs'

const proofDir = process.env.NESSIE_BILLING_CYCLES_PROOF_DIR
  ?? '/Users/dictator/Documents/Codex/2026-10-04/token-billing-proof/nessie/cycles'
const packageRoot = new URL('../../../packages/billing-statement-protocol/', import.meta.url)
const fixture = JSON.parse(await readFile(new URL('fixtures/billing-cycles-v2.example.json', packageRoot)))
const creditsFixture = JSON.parse(await readFile(new URL('fixtures/billing-credits-v1.example.json', packageRoot)))
const statementFixture = JSON.parse(await readFile(new URL('fixtures/billing-statement-v2.example.json', packageRoot)))
const addonsFixture = JSON.parse(await readFile(new URL('fixtures/billing-recurring-addons-v1.example.json', packageRoot)))
const subject = { product: 'nessie', organisation_id: ids.org,
  team_id: ids.team, user_id: ids.user }
const detail = {
  ...fixture.detail,
  product: { ...fixture.detail.product, identifier: 'nessie' },
  scope: { ...fixture.detail.scope, organisation_id: ids.org, team_id: ids.team },
  documents: fixture.detail.documents.map((document) => ({ ...document,
    download_action: document.download_action && { ...document.download_action,
      body: { ...document.download_action.body, ...subject } },
  })),
}
const summary = { cycle_id: detail.cycle_id, period: detail.period, state: detail.state,
  scope: detail.scope, product: detail.product, totals: detail.totals,
  document_available: detail.document_available }
const list = { ...fixture.list, subject, cycles: [summary] }
const olderList = { ...list,
  cycles: [{ ...summary, cycle_id: 'bcy_older',
    period: { ...summary.period, month: '2026-06' } }], next_cursor: null }
list.next_cursor = '2026-06:team'
const credits = { ...creditsFixture,
  storefront: { ...creditsFixture.storefront, identifier: 'nessie' },
  subject: { ...creditsFixture.subject,
    user_id: ids.user, organisation_id: ids.org, team_id: ids.team },
}
const statement = { ...statementFixture,
  product: { ...statementFixture.product, identifier: 'nessie' },
  subject: { ...statementFixture.subject,
    user_id: ids.user, organisation_id: ids.org, team_id: ids.team },
}
const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  await mkdir(proofDir, { recursive: true })
  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    for (const [label, theme] of [['light', 'daylight'], ['dark', 'midnight']]) {
    const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale: 'en-GB', acceptDownloads: true })
    await enforceHostedBillingPolicy(context, ADMIN_URL)
    await context.addInitScript((selectedTheme) => {
      window.localStorage.setItem('nessie.admin.token', 'sidebar-menus-fixture')
      window.localStorage.setItem('nessie.theme.choice', selectedTheme)
    }, theme)
    const shell = createSidebarMenuFixtures({ session: (account) => ({ ...account,
      user: { ...account.user, preferences: { ...account.user.preferences, theme } },
    }) })
    let servedDetail = detail
    let servedList = list
    const downloads = []
    await context.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      const path = url.pathname
      if (path === '/api/v1/billing-platform/billing/capability') return route.fulfill({ json: { data: {
        canManageBilling: true, canReadTeamUsage: false, canReadStatement: true,
        scope: { organisationId: ids.org, teamId: ids.team, tokenVersion: 7, userId: ids.user },
      } } })
      if (path === '/api/v1/billing-platform/billing/credits') return route.fulfill({ json: { data: credits } })
      if (path === '/api/v1/billing-platform/billing/overview') return route.fulfill({ json: { data: organisationOverview({ credits, statement, subject }) } })
      if (path === '/api/v1/billing-platform/billing/statement') return route.fulfill({ json: { data: statement } })
      if (path === '/api/v1/billing-platform/billing/recurring-addons') return route.fulfill({ json: { data: addonsFixture.recurring_addons } })
      if (path === '/api/v1/billing-platform/billing/cycles') return route.fulfill({ json: { data:
        url.searchParams.has('cursor') ? olderList : servedList } })
      if (path === '/api/v1/billing-platform/billing/invoices') return route.fulfill({ json: { data: {
        invoices: [], next_cursor: null } } })
      if (path === '/api/v1/billing-platform/billing/cycles/detail') return route.fulfill({ json: { data: servedDetail } })
      if (path === '/api/v1/billing-platform/billing/cycles/download') {
        const body = route.request().postDataJSON()
        downloads.push(body)
        const pdf = body.document_id.includes('monthly')
        return route.fulfill({ status: 200,
          body: pdf ? '%PDF-1.4\n%%EOF' : 'label,credits_consumed,customer_charge\nMetered usage,13000,US$13\n',
          headers: { 'content-type': pdf ? 'application/pdf' : 'text/csv',
            'content-disposition': 'attachment; filename="billing-document"' },
        })
      }
      return respondBillingShell(route, shell)
    })
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') console.error('browser', message.text()) })
    await page.goto(`${ADMIN_URL}/admin/billing`, { waitUntil: 'domcontentloaded' })
    try {
      await page.getByRole('link', { name: 'View billing cycles' }).click()
    } catch (error) {
      await writeFile(resolve(proofDir, `${viewport.name}-${label}-entry-diagnostic.txt`),
        `${page.url()}\n${await page.locator('body').innerText()}`)
      await page.screenshot({ path: resolve(proofDir, `${viewport.name}-${label}-entry-diagnostic.png`) })
      throw error
    }
    await page.getByRole('heading', { name: 'Billing cycles' }).waitFor()
    await page.getByRole('button', { name: 'Load older cycles' }).click()
    await page.getByText('2026-06 · Historical team billing').waitFor()
    assert.equal(await page.getByRole('button', { name: 'View cycle' }).count(), 2)
    await page.getByRole('button', { name: 'View cycle' }).first().click()
    await page.getByRole('button', { name: 'All cycles' }).click()
    assert.equal(await page.getByRole('button', { name: 'View cycle' }).count(), 2)
    // The list is still held on the way back from the invoices, and has to be drawn again.
    await page.getByRole('link', { name: 'Invoices and payments' }).click()
    await page.getByRole('heading', { name: 'Invoices and payments' }).waitFor()
    await page.goBack()
    await page.getByRole('button', { name: 'View cycle' }).first().click()
    await page.getByText(/Paid US\$20/u).waitFor()
    const visible = await page.locator('body').innerText()
    assert.doesNotMatch(visible, /provider.cost|markup|tariff_id|tokens|cache.write|reasoning/iu)
    assert.doesNotMatch(visible, /T00:00:00\.000Z/u)
    assert.match(visible, /Jul 2026|July 2026/u)
    assert.match(visible, /Outstanding US\$0/u)
    assert.match(visible, /Credits consumed 13,000/u)
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      if (viewport.width < 1024) {
        const smallControls = await page.locator('.admin-page-body button').evaluateAll((buttons) =>
          buttons.filter((button) => {
            const box = button.getBoundingClientRect()
            return box.width > 0 && box.height > 0 && (box.width < 44 || box.height < 44)
          }).map((button) => button.textContent))
        assert.deepEqual(smallControls, [], 'billing cycle actions need usable touch targets')
      }
      await captureBillingState(page, resolve(proofDir, `${viewport.name}-${label}.png`))
      await writeFile(resolve(proofDir, `${viewport.name}-${label}-content.txt`),
        await page.locator('body').innerText())
    for (const format of ['PDF', 'CSV']) {
      const [download] = await Promise.all([page.waitForEvent('download'),
        page.getByRole('button', { name: `Download ${format}` }).click()])
      const bytes = await readFile(await download.path())
      assert.match(bytes.toString(), format === 'PDF' ? /^%PDF-/u : /Metered usage,13000,US\$13/u)
      assert.doesNotMatch(bytes.toString(), /tokens|provider.cost|markup/iu)
    }
    assert.equal(downloads.length, 2)
    servedDetail = { ...detail, cycle_id: 'bcy_fractional',
      usage_lines: detail.usage_lines.map((line) => ({ ...line, credits_consumed: '9007199254740993.000002' })),
      credits: { ...detail.credits, consumed: '9007199254740993.000002',
        opening_balance: '9007199254740993.000001', closing_balance: '-0.000001' } }
    servedList = { ...list, next_cursor: null,
      cycles: [{ ...summary, cycle_id: servedDetail.cycle_id }] }
    await page.goto(`${ADMIN_URL}/admin/billing`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('link', { name: 'View billing cycles' }).click()
    await page.getByRole('button', { name: 'View cycle' }).click()
    await page.getByText(/Opening balance 9,007,199,254,740,993\.000001/u).waitFor()
    const fractional = await page.locator('body').innerText()
    assert.match(fractional, /Credits consumed 9,007,199,254,740,993\.000002/u)
    assert.match(fractional, /Closing balance -0\.000001/u)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await captureBillingState(page, resolve(proofDir, `${viewport.name}-${label}-fractional.png`))
    servedDetail = { ...detail, state: 'voided', documents: [], document_available: false,
      totals: detail.totals.map((total) => ({ ...total,
        subscription: total.outstanding, usage_charge: total.outstanding,
      credits_applied: total.outstanding, total_due: total.outstanding,
      total_paid: total.outstanding })) }
    servedList = { ...list, cycles: [{ ...summary, state: 'voided', totals: servedDetail.totals }] }
    await page.goto(`${ADMIN_URL}/admin/billing`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('link', { name: 'View billing cycles' }).click()
    await page.getByRole('button', { name: 'View cycle' }).first().click()
    await page.getByText('2026-07 · Voided').waitFor()
    await page.getByText(/No current amount due for this voided cycle/u).waitFor()
    assert.doesNotMatch(await page.getByRole('heading', { name: '2026-07 · Voided' }).locator('..').innerText(),
      /Subscription US\$0|Usage US\$0|Due US\$0|Outstanding US\$0/u)
    assert.equal(await page.getByText('No documents are available yet.').count(), 0)
    await captureBillingState(page, resolve(proofDir, `${viewport.name}-${label}-voided.png`))
    await page.getByRole('button', { name: 'All cycles' }).click()
    await verifyDocumentRecovery(page, { kind: 'cycles', proofDir, label: `${viewport.name}-${label}`,
      ready: () => page.getByRole('button', { name: 'View cycle' }).first().waitFor() })
    assert.deepEqual(pageErrors, [], 'cycle entry, fractional detail and recovery must not crash the shell')
    await context.close()
    }
  }
  console.log(`Nessie billing cycles proof: ${proofDir}`)
} finally {
  await browser?.close()
  await stopProcess(admin)
}
