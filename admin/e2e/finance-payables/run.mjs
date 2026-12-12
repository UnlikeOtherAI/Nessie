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
const availableReceiptId = '80027460-3f35-4dcc-9d60-36d4a29ca3c9'
const linkedReceiptId = '80027460-3f35-4dcc-9d60-36d4a29ca3ca'
const creditId = '80027460-3f35-4dcc-9d60-36d4a29ca3cb'
const reversalId = '80027460-3f35-4dcc-9d60-36d4a29ca3cc'
const recordedEntryId = '80027460-3f35-4dcc-9d60-36d4a29ca3cd'
const allocationId = '80027460-3f35-4dcc-9d60-36d4a29ca3ce'
const detachId = '80027460-3f35-4dcc-9d60-36d4a29ca3cf'
const date = '2026-01-02'
const supplier = { id: supplierId, name: 'Paper Workshop', reference: 'S-185' }
const suppliersPath = '/finance/live/cash/suppliers'
const money = amount => ({ currency: 'GBP', amount })

function payableFixture() {
  const fixture = createClientsFinanceFixture()
  const { organizationId, teamId } = fixture.binding
  let bill
  let adjustment
  let credit
  let creditReversal
  let allocation
  let detachment
  let write = true
  let blockPayment = true
  return { ...fixture, readOnly: () => { write = false }, async respond(route, request) {
    const { pathname, searchParams } = new URL(request.url())
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
    if (pathname === '/api/v1/integrations/mandatory-actions') return json({ data: [] })
    if (pathname === '/api/v1/finance/cash/payables/proposals') return json({ data: [] })
    if (pathname === '/api/v1/finance/cash/payables/unpaid') {
      const since = searchParams.get('since'), until = searchParams.get('until')
      const rows = bill && (!since || since <= bill.dueOn) && (!until || until >= bill.dueOn)
        ? [{ id: bill.id, reference: bill.reference, dueOn: bill.dueOn, total: bill.total, due: bill.due,
          supplierId, supplierName: supplier.name }] : []
      return json({ data: { organizationId, teamId, page: 1, ...(since && { since }), ...(until && { until }),
        count: rows.length, balances: rows.map(row => row.due), bills: rows } })
    }
    if (pathname === '/api/v1/finance/cash/payables/payment-entries') {
      assert.equal(searchParams.get('supplierId'), supplierId)
      assert.equal(searchParams.get('billId'), billId)
      const entries = [{ id: recordedEntryId, accountId, accountName: 'Team current account', date: '2026-02-04',
        bookedOn: '2026-02-04', description: 'Earlier stationery debit', money: money('2.00') }]
      return json({ data: { organizationId, teamId, billId, page: 1, total: 1, entries } })
    }
    if (request.method() === 'GET' && pathname === '/api/v1/finance/cash/reports/overview')
      return json({ data: { organizationId, teamId, through: adjustment?.date ?? date,
        balances: [money(adjustment ? '45.75' : '50.00')] } })
    if (pathname === '/api/v1/finance/cash') {
      if (request.method() === 'POST') {
        assert.deepEqual(request.postDataJSON().command, {
          action: 'supplier', name: supplier.name, reference: supplier.reference,
        })
        const code = 'FINANCE_CASH_DUPLICATE_SUPPLIER'
        return json({ error: { code, message: code, details: { organizationId, teamId, supplierId } } }, 409)
      }
      const area = searchParams.get('area')
      const rows = area === 'suppliers' ? [{ id: supplierId, title: supplier.name, reference: supplier.reference }]
        : area === 'receipts' ? [
          { id: availableReceiptId, title: 'Available receipt', receiptStatus: 'unposted' },
          { id: linkedReceiptId, title: 'Already linked receipt', receiptStatus: 'unposted', payableBill: { id: billId, supplierId } },
        ]
        : [{ id: accountId, title: 'Team current account', currency: 'GBP', amount: adjustment ? '45.75' : '50.00', date }]
      return json({ data: { organizationId, teamId, area, write, reconcile: write, page: 1,
        read: true, preferredCurrency: 'GBP', total: rows.length, rows } })
    }
    if (pathname !== '/api/v1/finance/cash/payables') return fixture.respond(route, request)
    if (request.method() === 'POST') {
      assert.equal(write, true)
      const { key, command } = request.postDataJSON()
      if (command.action === 'bill') {
        assert.equal(command.supplierId, supplierId)
        assert.equal(command.reference, 'INV-185')
        assert.deepEqual(command.money, money('10.50'))
        assert.equal(command.sourceReceiptId, availableReceiptId)
        bill = {
          id: billId, reference: command.reference, issuedOn: command.issuedOn, dueOn: command.dueOn,
          sourceReceiptId: command.sourceReceiptId, revision: 1, voidedOn: null,
          total: command.money, due: command.money,
        }
      } else if (command.action === 'payment' && command.existingEntryId) {
        assert.deepEqual(command, {
          action: 'payment', billId, expectedRevision: 4, date: '2026-02-04', reference: 'Allocated-185',
          amount: '2.00', accountId, existingEntryId: recordedEntryId,
        })
        bill = { ...bill, revision: 5, due: money('4.25') }
        allocation = { id: allocationId, kind: 'payment', reference: command.reference, date: command.date,
          money: money(command.amount), entryId: recordedEntryId, allocation: true, canReverse: true }
      } else if (command.action === 'reversal') {
        assert.equal(command.expectedRevision, 5)
        assert.equal(command.adjustmentId, allocationId)
        assert.equal(command.date, '2026-02-05')
        bill = { ...bill, revision: 6, due: money('6.25') }
        allocation = { ...allocation, canReverse: false }
        detachment = { id: detachId, kind: 'reversal', reference: command.reference, date: command.date,
          money: allocation.money, entryId: null, allocation: true, canReverse: false,
          reversesReference: allocation.reference }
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
      } else if (command.action === 'credit') {
        assert.equal(command.expectedRevision, 2)
        assert.equal(command.amount, '2.25')
        bill = { ...bill, revision: 3, due: money('4.00') }
        credit = { id: creditId, kind: 'credit', reference: command.reference, date: command.date,
          money: money(command.amount), entryId: null, canReverse: true }
      } else if (command.action === 'reverseCredit') {
        assert.equal(command.expectedRevision, 3)
        assert.equal(command.adjustmentId, creditId)
        bill = { ...bill, revision: 4, due: money('6.25') }
        credit = { ...credit, canReverse: false }
        creditReversal = { id: reversalId, kind: 'credit_reversal', reference: command.reference, date: command.date,
          money: credit.money, entryId: null, canReverse: false, reversesReference: credit.reference }
      } else throw new Error('Unexpected payable command ' + command.action)
      return json({ data: { key, resultId: billId } })
    }
    assert.equal(searchParams.get('supplierId'), supplierId)
    const selectedId = searchParams.get('billId')
    assert.ok(!selectedId || selectedId === billId)
    const activity = [detachment, allocation, creditReversal, credit, adjustment].filter(Boolean)
    return json({ data: { organizationId, teamId, supplier, write, page: 1,
      balances: bill ? [bill.due] : [], bills: bill && !selectedId ? [bill] : [], count: bill && !selectedId ? 1 : 0,
      selectedBill: bill && selectedId ? { ...bill,
        adjustments: activity.map(item => ({ ...item, canReverse: write && item.canReverse })),
        adjustmentCount: activity.length, canVoid: write && activity.length === 0 } : null } })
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
      if (response.status() >= 500 && path !== '/api/v1/finance/native/context') errors.push(response.status() + ' ' + path)
    })
    try {
      const button = name => page.getByRole('button', { name, exact: true }).filter({ visible: true })
      const clickHeaderAction = async name => {
        const action = button(name)
        if (await action.isVisible()) return action.click()
        await button('More page actions').click()
        await page.getByRole('menuitem', { name, exact: true }).click()
      }
      await page.bringToFront()
      await page.goto(adminUrl + '/finance')
      await page.waitForFunction(() => document.visibilityState === 'visible')
      const doorway = width === 390 ? page.getByText('Suppliers', { exact: true }).filter({ visible: true })
        : page.locator('[data-finance-live="home"]:visible').getByRole('button', { name: 'Suppliers', exact: true })
      await doorway.click()
      await page.waitForURL(url => url.pathname === suppliersPath)
      await button('Add supplier').click()
      await page.getByLabel(/^Name/).fill(supplier.name)
      await page.getByLabel(/^Reference/).fill(supplier.reference)
      await page.locator('form').getByRole('button', { name: 'Add supplier', exact: true }).click()
      await page.getByRole('alert').filter({ hasText: /supplier with these details already exists/ }).waitFor()
      await button('Open existing supplier').click()
      await page.waitForURL(url => url.pathname === suppliersPath + '/' + supplierId)
      await button('Save bill').click()
      await page.getByLabel(/^Reference/).fill('INV-185')
      await page.getByLabel(/^Bill date/).fill(date)
      await page.getByLabel(/^Due date/).fill('2026-02-02')
      await page.getByLabel(/^Currency/).selectOption('GBP')
      await page.getByLabel(/^Amount/).fill('10.50')
      const source = page.getByRole('combobox', { name: /^Source receipt/ })
      await source.selectOption(availableReceiptId)
      assert.equal(await source.getByRole('option', { name: 'Already linked receipt' }).count(), 0)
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
      await clickHeaderAction('Record supplier credit')
      await page.getByLabel(/^Reference/).fill('Credit-185')
      await page.getByLabel(/^Date/).fill('2026-02-02')
      await page.getByLabel(/^Amount/).fill('2.25')
      await button('Record supplier credit').click()
      await page.getByText('4.00 GBP', { exact: true }).waitFor()
      await button('Reverse supplier credit Credit-185').click()
      await page.getByLabel(/^Reason for reversal/).fill('Duplicate adjustment')
      await page.getByLabel(/^Date/).fill('2026-02-03')
      await button('Reverse supplier credit').click()
      await page.getByText('Supplier credit reversal · Credit-185', { exact: true }).waitFor()
      await page.getByText('6.25 GBP', { exact: true }).waitFor()
      await clickHeaderAction('Record payment already made')
      await page.getByRole('combobox', { name: 'Payment source' }).selectOption('existing')
      await page.getByRole('combobox', { name: /^Recorded debit/ }).selectOption(recordedEntryId)
      await page.getByLabel(/^Reference/).fill('Allocated-185')
      await button('Link a recorded debit').click()
      await page.getByText('4.25 GBP', { exact: true }).first().waitFor()
      await button('Detach payment link Allocated-185').click()
      await page.getByLabel(/^Reason for reversal/).fill('Linked to wrong bill')
      await page.getByLabel(/^Date/).fill('2026-02-05')
      await button('Detach payment link').click()
      await page.getByText('Payment link detached · Allocated-185', { exact: true }).waitFor()
      await page.getByText('6.25 GBP', { exact: true }).waitFor()
      fixture.readOnly()
      await page.goto(adminUrl + suppliersPath)
      await page.getByRole('tab', { name: 'Bills', exact: true }).click()
      await page.waitForURL(url => url.pathname === suppliersPath + '/bills')
      await page.getByText('6.25 GBP', { exact: true }).first().waitFor()
      await button('Filters').click()
      await page.getByLabel('Through', { exact: true }).fill('2026-02-01')
      await page.getByText('No records for this selection.', { exact: true }).waitFor()
      await page.getByLabel('Through', { exact: true }).fill('2026-02-02')
      await page.reload()
      await page.getByText('INV-185', { exact: true }).filter({ visible: true }).first().click()
      await page.waitForURL(url => url.searchParams.get('bill') === billId)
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
