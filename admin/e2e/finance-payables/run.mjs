import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { createClientsFinanceFixture } from '../clients-finance/fixtures.mjs'

const supplierId = '80027460-3f35-4dcc-9d60-36d4a29ca3c4'
const billId = '80027460-3f35-4dcc-9d60-36d4a29ca3c5'
const accountId = '80027460-3f35-4dcc-9d60-36d4a29ca3c6'
const entryId = '80027460-3f35-4dcc-9d60-36d4a29ca3c7'
const adjustmentId = '80027460-3f35-4dcc-9d60-36d4a29ca3c8'
const date = '2026-01-02'
const supplier = { id: supplierId, name: 'Paper Workshop', reference: 'S-185' }
const suppliersPath = '/finance/live/cash/suppliers'
const money = amount => ({ currency: 'GBP', amount })

function payableFixture() {
  const fixture = createClientsFinanceFixture()
  const { organizationId, teamId } = fixture.binding
  let bill
  let adjustment
  let write = true
  let blockPayment = true
  return { ...fixture, readOnly: () => { write = false }, async respond(route, request) {
    const { pathname, searchParams } = new URL(request.url())
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
    if (pathname === '/api/mandatory-actions') return json({ data: [] })
    if (request.method() === 'GET' && pathname === '/api/finance/cash/reports/overview')
      return json({ data: { organizationId, teamId, through: adjustment?.date ?? date,
        balances: [money(adjustment ? '45.75' : '50.00')] } })
    if (pathname === '/api/finance/cash') {
      const area = searchParams.get('area')
      const rows = area === 'suppliers' ? [{ id: supplierId, title: supplier.name, reference: supplier.reference }]
        : [{ id: accountId, title: 'Team current account', currency: 'GBP', amount: adjustment ? '45.75' : '50.00', date }]
      return json({ data: { organizationId, teamId, area, write, reconcile: write, page: 1,
        read: true, preferredCurrency: 'GBP', total: rows.length, rows } })
    }
    if (pathname !== '/api/finance/cash/payables') return fixture.respond(route, request)
    if (request.method() === 'POST') {
      assert.equal(write, true)
      const { key, command } = request.postDataJSON()
      if (command.action === 'bill') {
        assert.equal(command.supplierId, supplierId)
        assert.equal(command.reference, 'INV-185')
        assert.deepEqual(command.money, money('10.50'))
        bill = { id: billId, reference: command.reference, issuedOn: command.issuedOn, dueOn: command.dueOn,
          sourceReceiptId: null, revision: 1, total: command.money, due: command.money }
      } else if (command.action === 'payment') {
        assert.equal(command.accountId, accountId)
        assert.equal(command.billId, billId)
        assert.equal(command.expectedRevision, 1)
        if (blockPayment) {
          blockPayment = false
          return json({ error: { code: 'FINANCE_CASH_CLOSED_PERIOD', message: 'FINANCE_CASH_CLOSED_PERIOD' } }, 409)
        }
        assert.equal(command.amount, '4.25')
        bill = { ...bill, revision: 2, due: money('6.25') }
        adjustment = { id: adjustmentId, kind: 'payment', reference: command.reference, date: command.date,
          money: money(command.amount), entryId, canReverse: true }
      } else throw new Error('Unexpected payable command ' + command.action)
      return json({ data: { key, resultId: billId } })
    }
    assert.equal(searchParams.get('supplierId'), supplierId)
    const selectedId = searchParams.get('billId')
    assert.ok(!selectedId || selectedId === billId)
    return json({ data: { organizationId, teamId, supplier, write, page: 1,
      balances: bill ? [bill.due] : [], bills: bill && !selectedId ? [bill] : [], count: bill && !selectedId ? 1 : 0,
      selectedBill: bill && selectedId ? { ...bill,
        adjustments: adjustment ? [{ ...adjustment, canReverse: write }] : [],
        adjustmentCount: adjustment ? 1 : 0 } : null } })
  } }
}

process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
process.env.NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE = '1'
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/finance')
  for (const width of [1280, 390]) {
    const fixture = payableFixture()
    const { page, context } = await createCommsPage(browser, fixture, width, 900)
    page.setDefaultTimeout(180_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('response', response => {
      const path = new URL(response.url()).pathname
      // The shared shell fixture explicitly refuses native receivables.
      if (response.status() >= 500 && path !== '/api/finance/native/context') errors.push(response.status() + ' ' + path)
    })
    try {
      const button = name => page.getByRole('button', { name, exact: true }).filter({ visible: true })
      await page.bringToFront()
      await page.goto(adminUrl + '/finance')
      await page.waitForFunction(() => document.visibilityState === 'visible')
      const doorway = width === 390 ? page.getByText('Suppliers', { exact: true }).filter({ visible: true })
        : page.locator('[data-finance-live="home"]:visible').getByRole('button', { name: 'Suppliers', exact: true })
      await doorway.click()
      await page.waitForURL(url => url.pathname === suppliersPath)
      await button(supplier.name).click()
      await button('Save bill').click()
      await page.getByLabel(/^Reference/).fill('INV-185')
      await page.getByLabel(/^Bill date/).fill(date)
      await page.getByLabel(/^Due date/).fill('2026-02-02')
      await page.getByLabel(/^Currency/).selectOption('GBP')
      await page.getByLabel(/^Amount/).fill('10.50')
      await button('Save bill').click()
      await page.waitForURL(url => url.searchParams.get('bill') === billId)
      await button('Record payment already made').click()
      await page.getByLabel(/^Reference/).fill('Pay-185')
      await page.getByLabel(/^Date/).fill(date)
      await page.getByLabel(/^Amount/).fill('4.25')
      await page.getByRole('combobox', { name: /^Account/ }).selectOption(accountId)
      await button('Record payment already made').click()
      await page.getByRole('alert').filter({ hasText: /closed/i }).waitFor()
      await page.getByLabel(/^Date/).fill('2026-02-02')
      await button('Record payment already made').click()
      await page.getByText('6.25 GBP', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.reload()
      await page.getByText('6.25 GBP', { exact: true }).waitFor()
      fixture.readOnly()
      await page.reload()
      await page.getByText('6.25 GBP', { exact: true }).waitFor()
      assert.equal(await button('Record payment already made').count(), 0)
      assert.deepEqual(fixture.unhandled, [])
      assert.deepEqual(errors, [])
      console.log(`Supplier bill and recorded payment flow passed at ${width}px`)
    } catch (error) {
      const visibility = await page.evaluate(() => document.visibilityState).catch(() => 'unknown')
      console.error(page.url(), visibility, await page.locator('body').innerText({ timeout: 5000 }).catch(() => ''),
        errors, fixture.calls.slice(-12), fixture.unhandled)
      throw error
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await admin.stop()
}
