import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { bankFixture, ids } from '../finance-bank/fixture.mjs'

process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
process.env.NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE = '1'
const admin = await startAdmin()
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
const shots = process.env.FINANCE_LIST_SHOTS_DIR
if (shots) await mkdir(shots, { recursive: true })
const base = '/finance/live/cash/'
try {
  await warmAdmin(browser, '/finance')
  for (const width of [1280, 390]) {
    const fixture = bankFixture()
    const scope = { organizationId: fixture.binding.organizationId, teamId: fixture.binding.teamId }
    const writes = []
    const { page, context } = await createCommsPage(browser, { respond(route, request) {
      const { pathname, searchParams } = new URL(request.url())
      const json = data => route.fulfill({ json: { data } })
      if (pathname.startsWith('/api/finance/') && request.method() !== 'GET') {
        writes.push(pathname)
        return route.abort()
      }
      if (pathname === '/api/finance/cash/labels') return json({ ...scope, write: true, labels: [] })
      if (pathname === '/api/finance/cash/reports') return json({ ...scope, page: 1, total: 30, sources: [], exports: [],
        balances: [], totals: [], reporting: null, canExport: false, excludedMissingRate: 0, excludedOutOfRange: 0,
        period: { since: searchParams.get('since'), until: searchParams.get('until') } })
      if (pathname === '/api/finance/general-ledger/reports') return json({ statement: null })
      if (pathname === '/api/finance/general-ledger') return json({ ...scope, today: '2026-11-03',
        canWrite: false, canClose: false, accounts: [], book: { id: ids.account, currency: 'GBP',
          opensOn: '2026-01-01', closedThrough: null, throughSequence: '200' } })
      if (pathname === '/api/finance/general-ledger/history') {
        const before = searchParams.get('before')
        return json({ ...scope, rows: [], throughSequence: '200', next: !before ? '150' : before === '150' ? '100' : null })
      }
      if (pathname === '/api/finance/cash' && searchParams.get('area') === 'receipts') {
        const selectedReceiptStatus = searchParams.get('receiptStatus') === 'auto' ? 'unposted' : searchParams.get('receiptStatus')
        return json({ ...scope, area: 'receipts', selectedReceiptStatus, read: true, write: true, reconcile: false,
          preferredCurrency: 'GBP', total: 1, page: 1, rows: [{ id: ids.entry, title: 'Printing',
            receiptStatus: selectedReceiptStatus, amount: '9.00', currency: 'GBP' }] })
      }
      return fixture.respond(route, request)
    } }, width, 900)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('requestfailed', req => errors.push(new URL(req.url()).pathname + ' ' + req.failure()?.errorText))
    page.setDefaultTimeout(30_000)
    const button = name => page.getByRole('button', { name, exact: true }).filter({ visible: true })
    const visit = path => page.goto(adminUrl + path, { waitUntil: 'domcontentloaded' })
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
      await page.waitForURL(url => url.pathname.endsWith('/edit/entry'))
      await page.reload()
      await page.getByLabel(/^Description/).fill('Petty cash')
      await button('Cancel').click()
      await page.getByRole('dialog').getByRole('button', { name: 'Stay' }).click()
      assert.equal(await page.getByLabel(/^Description/).inputValue(), 'Petty cash')
      await page.goBack()
      await page.getByRole('dialog').getByRole('button', { name: 'Discard changes' }).click()
      await page.waitForURL(url => url.pathname === base + 'transactions')
      await button('Filters').click()
      const filters = page.getByRole('dialog', { name: 'Filters' })
      await filters.getByLabel('From', { exact: true }).fill('2026-01-05')
      assert.equal(new URL(page.url()).searchParams.has('since'), false)
      await filters.getByRole('button', { name: 'Apply period' }).click()
      await page.waitForURL(url => url.searchParams.get('since') === '2026-01-05')
      await visit(base + 'receipts')
      await page.getByText('Printing', { exact: true }).first().waitFor()
      await choose('Status', 'Recorded', 'radio')
      await page.waitForURL(url => url.searchParams.get('status') === 'posted')
      await visit(base + 'reconciliation')
      await choose('Bank reconciliation', 'Statements')
      await page.waitForURL(url => url.searchParams.get('tab') === 'statements')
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
        await page.waitForURL(url => url.searchParams.get('before') === cursor)
      }
      await page.reload()
      await footer.getByRole('button', { name: 'Previous page' }).click()
      await page.waitForURL(url => url.searchParams.get('before') === '150')
      assert.equal(new URL(page.url()).searchParams.get('throughSequence'), '200')
      assert.deepEqual(writes, [])
      console.log('Finance list editor, filters, tabs and paging passed at', width)
    } catch (error) {
      console.error(width, page.url(), await page.locator('body').innerText(), errors.slice(-15))
      throw error
    } finally { await context.close() }
  }
} finally { await browser.close(); await admin.stop() }
