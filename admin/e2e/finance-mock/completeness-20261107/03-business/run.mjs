import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../../navigation/lib/config.mjs'
import { startSourceServer } from './source-server.mjs'

// Local review only. No API, database, provider or workspace build is started.
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the worktree')
await mkdir(output, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const server = await startSourceServer()
const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
assert.equal(health.status, 200)
assert.match(await health.text(), /@vite\/client/)
const browser = await launchBrowser()
const results = []
const runtime = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = [], requests = [], consoleErrors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const at = async id => {
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading mock screen' }).waitFor({ state: 'detached' })
    }
    const start = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`)
      await at(id)
    }
    const click = async (label, destination) => {
      await page.getByRole('button', label === 'Back'
        ? { name: /^Back from / } : { name: label, exact: true }).click()
      if (destination) await at(destination)
    }
    const row = async (label, destination) => {
      await page.locator('div[role="button"][data-finance-node]').filter({ hasText: label }).last().click()
      await at(destination)
    }
    const nav = async (label, destination) => {
      if (width === 390) await click('Finance menu')
      await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name: label, exact: true }).click()
      await at(destination)
    }
    const body = () => page.locator('[data-finance-screen]').innerText()
    const capture = async id => {
      const name = `${id}-${width}`
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: resolve(output, `${name}.png`), fullPage: true, animations: 'disabled' })
      await writeFile(resolve(output, `${name}.txt`), await page.locator('body').ariaSnapshot())
      return `${name}.png`
    }
    const record = async (id, expected, predicate, evidence) => {
      const observed = await body()
      results.push({ id, width, expected, passed: predicate(observed), observed,
        screenshot: await capture(evidence ?? id) })
    }
    const test = async (name, fn) => {
      try { await fn(); console.log(`${width} ${name}: observed`) }
      catch (error) {
        results.push({ id: name, width, blocked: true, error: String(error),
          screenshot: await capture(`blocked-${name}`).catch(() => null) })
        console.error(`${width} ${name}: ${error}`)
      }
    }
    // Setup failures stop here, rather than masquerading as business findings.
    await start('overview')
    await test('entry-and-customer', async () => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`)
      await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name: 'Invoices', exact: true }).click()
      await at('invoices')
      await row('INV-014', 'invoice')
      await click('Record payment', 'payment_new')
      await click('Link an existing transaction', 'payment_pick')
      await row('Oak & Co', 'payment_link_confirm')
      await click('Link payment', 'invoice_paid')
      await record('supported-standard-payment', '£1,200 received, zero remaining',
        text => text.includes('£1,200.00 GBP received') && text.includes('£0.00 remaining'))
      await click('Back to invoices', 'invoices')
      await row('INV-014', 'invoice')
      await record('supported-standard-reopen', 'Reopened invoice stays paid',
        text => text.includes('£1,200.00 GBP received') && text.includes('remaining £0.00'))
      // Paid invoice omits Open customer; the existing list doorway owns Clients.
      await click('Back', 'invoices')
      await click('Open customers in Clients', 'clients')
      await row('Oak & Co', 'clients_customer')
      await record('03-002-customer-paid-summary', 'Customer invoice row reflects zero outstanding',
        text => !text.includes('£750.00 outstanding'))
    })
    for (const mode of ['new', 'existing']) await test(`overdue-payment-${mode}`, async () => {
      await start('invoices')
      await row('INV-013', 'invoice_overdue')
      await click('Record payment', 'payment_new_013')
      if (mode === 'new') {
        await click('Review new £300.00 entry', 'payment_review_013')
        await click('Create and link new £300.00 entry', 'invoice_013_paid')
      } else {
        await click('Inspect existing incoming transactions', 'payment_pick_013')
        await row('Oak & Co', 'payment_link_013')
        await click('Link existing payment', 'invoice_013_paid')
      }
      await capture(`013-${mode}-paid`)
      await click('Back to invoices', 'invoices')
      await record(`03-001-${mode}-list`, 'INV-013 stays paid after completed payment',
        text => !text.includes('Due 30 Oct · overdue by 5 days'))
      await row('INV-013', 'invoice_overdue')
      await record(`03-001-${mode}-reopen`, 'Reopened INV-013 has zero remaining and no Record payment',
        text => !text.includes('£300.00 GBP remaining') && !text.includes('Record payment'))
    })
    await test('issue-send-and-customer-return', async () => {
      await start('invoice_new')
      await record('03-007-business-copy', 'Invoice content does not expose fixture implementation copy',
        text => !text.includes('This sample also includes'))
      await click('Add invoice line', 'invoice_lines')
      await click('Save two-line draft', 'invoice_multiline_draft')
      await click('Issue invoice', 'invoice_issue')
      await click('Issue invoice', 'invoice_issued')
      await click('Preview invoice', 'invoice_issued_preview')
      await record('supported-lines-and-tax', 'Both authored lines and £510 net / £90 VAT / £600 total survive issue',
        text => text.includes('Printed handbook') && text.includes('Design services') && text.includes('£510.00'))
      await click('Back', 'invoice_issued')
      await click('Open customer', 'clients_customer')
      await record('03-002-customer-issued-summary', 'Customer INV-015 row reflects issued lifecycle',
        text => !text.includes('Draft · consulting'))
      await row('INV-015', 'invoice_draft')
      await record('03-002-customer-issued-destination', 'Customer doorway reopens issued invoice without draft editing',
        text => !text.includes('Edit draft') && !text.includes('No payment is due until'))
      await start('invoice_draft')
      await click('Issue invoice', 'invoice_issue')
      await click('Issue invoice', 'invoice_issued')
      await click('Ask agent to send invoice', 'agent_send')
      await click('Delivery response lost', 'invoice_delivery_uncertain')
      await click('Check existing outcome', 'agent_sent')
      await capture('send-existing-outcome')
      await click('Return to invoice', 'invoice_issued')
      await record('03-003-send-recovery', 'Verified existing send outcome marks invoice sent',
        text => text.toLowerCase().includes('issued · sent to customer') && !text.toLowerCase().includes('issued · not sent'))
      await click('Ask agent to send invoice', 'agent_send')
      await click('Mailbox access rejected', 'invoice_delivery_failed')
      await click('Reconnect the same connection', 'invoice_mailbox_reconnect')
      await click('Connection restored · review retained request', 'agent_send')
      await click('Send this message', 'agent_sent')
      await click('Return to invoice', 'invoice_issued')
      await record('supported-normal-send', 'Normal reviewed send marks invoice sent',
        text => text.toLowerCase().includes('issued · sent to customer'))
    })
    await test('remaining-line-lifecycle', async () => {
      await start('invoice_lines')
      await click('Remove Design services', 'invoice_line_removed')
      await click('Review remaining-line draft', 'invoice_remainder_draft')
      await click('Review issue', 'invoice_remainder_issue')
      await click('Issue £60.00 invoice', 'invoice_remainder_issued')
      await click('View remaining-line PDF', 'invoice_remainder_issued_pdf')
      await record('supported-retained-line', 'Retained handbook invoice PDF preserves net 60, VAT 0',
        text => text.includes('£60.00') && text.includes('£0.00') && !text.includes('£540.00'))
      await click('Return to remaining-line invoice', 'invoice_remainder_issued')
      await click('Review customer email', 'invoice_remainder_send')
      await click('Send reviewed message', 'invoice_remainder_sent')
      await click('Record payment', 'invoice_remainder_payment')
      await click('Review new £60.00 payment', 'invoice_remainder_payment_review')
      await click('Create and allocate £60.00', 'invoice_remainder_paid')
      await click('Return to invoices', 'invoices')
      await row('INV-015', 'invoice_remainder_paid')
      await record('supported-retained-line-paid', 'Reopened retained-line invoice remains paid at £60',
        text => text.includes('£60.00') && text.includes('£0.00'))
    })
    await test('overpayment-full-credit-refund', async () => {
      await start('payment_invalid')
      await click('Allocate the £800.00 receipt', 'payment_overage')
      await click('Review allocation', 'payment_overage_review')
      await click('Allocate £750.00', 'payment_overage_done')
      await click('Return to invoice', 'invoice_paid')
      await record('supported-overpayment', 'Actual £1,250 receipts retained, £50 unallocated, invoice paid once',
        text => text.includes('£1,250.00') && text.includes('£50.00'))
      await click('Credit or refund paid invoice', 'paid_invoice_credit')
      await click('Record full £1,200.00 credit', 'paid_invoice_credited')
      await click('Record or link £1,200.00 refund', 'paid_refund_pick')
      await click('Record a new refund', 'paid_refund_new')
      await click('Create and link refund', 'paid_refund_done')
      await click('Back', 'invoice')
      await record('supported-customer-refund-final', 'Refund linked once, £50 remains customer credit, no repeated full refund action',
        text => text.includes('Refund recorded and linked once') && text.includes('£50.00')
          && !text.includes('Record or link £1,200.00 refund'))
    })
    await test('partial-paid-credit-existing-refund', async () => {
      await start('invoice')
      await click('Credit or cancel', 'invoice_cancel')
      await click('Prepare credit note', 'invoice_credit')
      await click('Review credit note', 'invoice_credit_review')
      await click('Confirm credit note', 'invoice_credited')
      await click('Record or link £450.00 refund', 'customer_refund')
      await click('Link an existing £450.00 refund', 'customer_refund_existing')
      await click('Link existing refund', 'customer_refund_done')
      await click('Back', 'invoice')
      await record('supported-partial-paid-credit-refund', 'Original £450 payment retained after credit and linked existing refund',
        text => text.includes('Original payment: £450.00') && text.includes('Refund recorded and linked once')
          && !text.includes('Record or link £450.00 refund'))
    })
    await test('issued-cancellation', async () => {
      await start('invoice_draft')
      await click('Issue invoice', 'invoice_issue')
      await click('Issue invoice', 'invoice_issued')
      await click('Cancel invoice', 'invoice_015_cancel')
      await click('Keep invoice', 'invoice_issued')
      await click('Cancel invoice', 'invoice_015_cancel')
      await click('Cancel invoice', 'invoice_015_cancelled')
      await click('Back', 'invoices')
      await row('INV-015', 'invoice_015_cancelled')
      await record('supported-issued-cancel', 'Cancelled unpaid invoice retains no amount due when reopened',
        text => text.toLowerCase().includes('cancelled') && text.includes('No amount is due'))
    })
    for (const mode of ['existing', 'new']) await test(`supplier-payment-${mode}`, async () => {
      await start('suppliers')
      await row('Studio Power', 'supplier_power')
      await row('SP-224', 'supplier_bill')
      await click('Original and reviewed fields', 'supplier_bill_source')
      await record(`supported-supplier-source-${mode}`, 'SP-224 original and reviewed net 200 / tax 40 / gross 240',
        text => text.includes('SP-224') && text.includes('£200.00') && text.includes('£40.00') && text.includes('£240.00'))
      await click('Back', 'supplier_bill')
      await click('Record or link payment', 'supplier_pay')
      if (mode === 'existing') {
        await row('Studio Power · SP224B', 'supplier_pay_confirm')
        await click('Confirm payment allocation', 'supplier_bill_paid')
      } else {
        await click('Record a payment without a bank entry', 'supplier_pay_new')
        await click('Review payment', 'supplier_pay_new_confirm')
        await click('Create and allocate £140.00', 'supplier_bill_paid')
      }
      await click('Back', 'supplier_bill')
      await record(`supported-supplier-paid-${mode}`, 'Supplier invoice retains £240 paid, £0 due, hides payment action',
        text => text.includes('£240.00 paid · £0.00 due') && !text.includes('Record or link payment'))
      if (mode === 'new') {
        await nav('Transactions', 'transactions')
        await record('03-008-new-supplier-payment-ledger', 'New 4 November SP224B £140 payment appears among newest entries',
          text => text.includes('SP224B') && text.includes('£140.00'))
      }
    })
    await test('supplier-credit-refund-retention', async () => {
      await start('suppliers')
      await row('OfficeLab', 'supplier')
      await row('CN-1082', 'credit_note')
      await click('View original', 'credit_note_source')
      await record('supported-credit-original', 'Supplier credit original preserves source identity and £12 credit',
        text => text.includes('CN-1082') && text.includes('£12.00'))
      await click('Return to credit note', 'credit_note')
      await click('Link refund transaction', 'refund')
      await click('Link refund', 'credit_note')
      await record('03-004-supplier-refund', 'Credit note visibly retains refund link and prevents repeated allocation',
        text => !text.includes('Link refund transaction'))
    })
    await test('missing-recovery-actions', async () => {
      await start('invoice_draft')
      await record('03-005-draft-discard', 'Draft offers a scoped discard/delete action',
        text => /Discard draft|Delete draft/.test(text))
      await start('invoice')
      await row('Payment · 1 November', 'invoice_payment')
      await record('03-006-payment-reversal', 'Payment detail offers unlink/reverse or a corrective entry doorway',
        text => /Unlink|Reverse|Remove allocation|Correct payment/.test(text))
    })
    await test('readonly-boundary', async () => {
      await start('readonly_finance')
      await click('Open shared receipt', 'permission_readonly')
      await click('View original', 'readonly_source')
      await click('Back', 'permission_readonly')
      await record('supported-readonly-boundary', 'Shared receipt returns to view-only context without payment actions',
        text => text.includes('view-only') && !text.includes('Record payment'))
    })
    runtime.push({ width, errors, requests, consoleErrors,
      overflowAtEnd: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2) })
    await context.close()
  }
} finally {
  await browser.close()
  await server.close()
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ revision, worktree: REPO_ROOT,
    adminUrl: ADMIN_URL, health: 'HTTP 200 with @vite/client', results, runtime }, null, 2))
}
console.log(JSON.stringify({ revision, observations: results.length,
  failed: results.filter(result => !result.passed).map(result => ({ id: result.id, width: result.width,
    blocked: result.blocked })) }, null, 2))
process.exitCode = results.some(result => !result.passed) ? 1 : 0
