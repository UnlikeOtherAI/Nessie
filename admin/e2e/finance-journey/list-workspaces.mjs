import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
process.env.NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE = '1'
const admin = await startAdmin()
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
const shots = process.env.FINANCE_LIST_SHOTS_DIR
if (shots) await mkdir(shots, { recursive: true })
const base = '/finance/live/cash/'
try {
  const fixture = '/e2e/finance-journey/list-workspaces.html'
  const routeUrl = url => new URL(url.hash.slice(1), url.origin)
  await warmAdmin(browser, fixture + '#/finance/live/cash/transactions')
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('requestfailed', req => errors.push(new URL(req.url()).pathname + ' ' + req.failure()?.errorText))
    page.setDefaultTimeout(30_000)
    const button = name => page.getByRole('button', { name, exact: true }).filter({ visible: true })
    const visit = path => page.goto(adminUrl + fixture + '#' + path, { waitUntil: 'domcontentloaded', timeout: 180_000 })
    const choose = async (label, value, role = 'tab') => {
      const option = page.getByRole(role, { name: value, exact: true })
      await option.or(button(label)).first().waitFor()
      if (await option.isVisible()) await option.click()
      else { await button(label).click(); await page.getByRole('option', { name: value, exact: true }).click() }
    }
    const shot = async name => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      if (shots) await page.screenshot({ path: join(shots, width + '-' + name + '.png') })
    }
    try {
      await visit(base + 'transactions')
      await button('Record transaction').click()
      await page.waitForURL(url => routeUrl(url).pathname.endsWith('/edit/entry'))
      await page.reload()
      await page.getByLabel(/^Description/).fill('Petty cash')
      await button('Cancel').click()
      await page.getByRole('dialog').getByRole('button', { name: 'Stay' }).click()
      assert.equal(await page.getByLabel(/^Description/).inputValue(), 'Petty cash')
      await page.goBack()
      await page.getByRole('dialog').getByRole('button', { name: 'Discard changes' }).click()
      await page.waitForURL(url => routeUrl(url).pathname === base + 'transactions')
      await button('Filters').click()
      const filters = page.getByRole('dialog', { name: 'Filters' })
      await filters.getByLabel('From', { exact: true }).fill('2026-01-05')
      assert.equal(routeUrl(new URL(page.url())).searchParams.has('since'), false)
      await filters.getByRole('button', { name: 'Apply period' }).click()
      await page.waitForURL(url => routeUrl(url).searchParams.get('since') === '2026-01-05')
      await visit(base + 'receipts')
      await page.getByText('Printing', { exact: true }).first().waitFor()
      await choose('Status', 'Recorded', 'radio')
      await page.waitForURL(url => routeUrl(url).searchParams.get('status') === 'posted')
      await visit(base + 'reconciliation')
      await choose('Bank reconciliation', 'Statements')
      await page.waitForURL(url => routeUrl(url).searchParams.get('tab') === 'statements')
      await page.getByRole('tabpanel', { name: 'Statements', exact: true }).waitFor()
      await button('Filters').waitFor()
      await shot('bank')
      await visit(base + 'reports')
      await page.locator('.admin-page-footer').getByRole('button', { name: 'Next page' }).waitFor()
      await choose('Reports', 'Accounting statements')
      await choose('Accounting statements', 'Balance sheet')
      await page.getByRole('tabpanel', { name: 'Balance sheet', exact: true }).waitFor()
      await shot('reports')
      await visit('/finance/live/general-ledger/history')
      const footer = page.locator('.admin-page-footer')
      for (const cursor of ['150', '100']) {
        await footer.getByRole('button', { name: 'Next page' }).click()
        await page.waitForURL(url => routeUrl(url).searchParams.get('before') === cursor)
      }
      await page.reload()
      await footer.getByRole('button', { name: 'Previous page' }).click()
      await page.waitForURL(url => routeUrl(url).searchParams.get('before') === '150')
      assert.equal(routeUrl(new URL(page.url())).searchParams.get('throughSequence'), '200')
      assert.deepEqual(errors.filter(message => !message.includes('net::ERR_ABORTED')), [])
      console.log('Finance list editor, filters, tabs and paging passed at', width)
    } catch (error) {
      console.error(width, page.url(), await page.locator('body').innerText(), errors.slice(-15))
      throw error
    } finally { await context.close() }
  }
} finally { await browser.close(); await admin.stop() }
