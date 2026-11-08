import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { createServer } from 'vite'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_PORT, ADMIN_URL, ADMIN_ROOT, REPO_ROOT } from '../../navigation/lib/config.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const base = process.env.FINANCE_CASH_BASE === '1'
const baseRevision = 'f1aaa86f7885b083d7985d2f318b73110f2dbf4f'
const git = args => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const revision = base ? baseRevision : git(['rev-parse', 'HEAD'])
const results = [], flows = []
await mkdir(output, { recursive: true })
const server = await createServer({ root: ADMIN_ROOT, configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
  resolve: { alias: { '@nessie/executor-protocol': resolve(REPO_ROOT, 'executor/packages/protocol/src') } },
  cacheDir: resolve(ADMIN_ROOT, `node_modules/.vite-finance-cash-${base ? 'base' : 'after'}`),
  optimizeDeps: { entries: ['e2e/finance-mock/index.html'] },
  plugins: base ? [{ name: 'immutable-cash-base', enforce: 'pre', load(id) {
    const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
    if (path.startsWith('admin/src/components/features/finance/') && /\.tsx?$/.test(path)
      || ['admin/src/pages/FinancePage.tsx', 'admin/src/navigation/finance-surfaces.ts'].includes(path)
      || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)) {
      return execFileSync('git', ['show', `${baseRevision}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
    }
  } }] : [],
  server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1',
    ...base ? { watch: { ignored: ['**/admin/src/**'] } } : {} },
})
let browser, currentPage
try {
  await server.listen()
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.equal(health.status, 200)
  assert.match(await health.text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    let page = await context.newPage()
    const errors = [], requests = []
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const wait = async id => {
      await screen(id).waitFor()
      await screen(id).locator('p[role="status"]').filter({ hasText: /^Loading page/ }).waitFor({ state: 'hidden' })
      if (width === 1280 && !await page.getByRole('dialog').count()) {
        await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
      }
      await page.evaluate(() => document.fonts.ready)
    }
    const start = async (id, menu = false, retained = false) => {
      await page.close()
      page = await context.newPage()
      currentPage = page
      page.setDefaultTimeout(15000)
      page.on('pageerror', error => errors.push(String(error)))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      page.on('request', request => { if (/\/api\//.test(request.url())) requests.push(request.url()) })
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}${menu ? '&entry=menu' : ''}`
        + (retained ? `&retained=${width === 1280 ? 'split' : '1'}` : ''),
        { waitUntil: 'domcontentloaded', timeout: 120000 })
      if (!menu || width === 1280) await wait(id)
      else await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
    }
    const capture = async (name, newState = false) => {
      await page.evaluate(() => document.fonts.ready)
      const foreground = page.locator('[data-finance-screen]:not([inert] *)').filter({ visible: true })
      await foreground.evaluate(element => {
        for (const child of element.querySelectorAll('*')) if (child.scrollTop) child.scrollTop = 0
      })
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      const dialog = page.getByRole('dialog').last()
      const text = await (await dialog.isVisible() ? dialog : page.locator('main')).innerText()
      await writeFile(resolve(output, `${name}-${width}.txt`), text)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name)
      results.push({ name, width, newState, screen: await foreground.getAttribute('data-finance-screen'),
        errors: [...errors], apiRequests: [...requests] })
    }
    const menu = async label => {
      const dialog = page.getByRole('dialog')
      if (await dialog.count()) {
        await dialog.last().getByRole('button', { name: 'Close', exact: true }).click()
      }
      if (width === 390 && !await page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) {
        await page.getByRole('button', { name: 'Finance menu', exact: true }).click()
      }
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: label, exact: true }).click()
    }
    const click = async label => page.getByRole('button', { name: label, exact: true }).click()
    const row = async text => page.getByRole('row').filter({ hasText: new RegExp(text) })
      .or(page.locator('button[data-finance-node]').filter({ hasText: new RegExp(text) })).first().click()
    const back = async () => {
      const dialog = page.getByRole('dialog')
      if (await dialog.count()) await dialog.last().getByRole('button', { name: 'Close', exact: true }).click()
      else await page.getByRole('button', { name: /^Back/ }).first().click()
    }

    await start('overview', true)
    await menu('Receipts'); await wait('receipts')
    await row('OfficeLab.*OL-1082'); await wait('receipt_review')
    await click('Mark ready'); await wait('receipt_ready_linked')
    flows.push({ width, name: 'ordinary Finance menu, receipt review and Ready' })
    await start('transaction_evidence')
    await click('Unlink receipt only'); await wait('transaction_evidence_unlinked')
    await click('Return to transaction'); await wait('transaction_edit')
    await menu('Receipts'); await wait('receipts')
    await row('OfficeLab.*OL-1082'); await wait('receipt_review')
    await click('Mark ready'); await wait('receipt_ready_unlinked')
    await click('Create transaction'); await wait('transaction_new')
    await page.getByLabel('Payee or payer', { exact: true }).fill('Cash joins paper')
    await page.getByLabel('Amount · GBP', { exact: true }).fill('84.00')
    await page.getByLabel('Reference', { exact: true }).fill('CASH-JOIN-84')
    await click('Manage receipt evidence'); await wait('new_transaction_evidence')
    await capture('new-evidence-selected')
    await click('Return to transaction'); await wait('transaction_new')
    if (!base) assert.equal(await page.getByLabel('Reference', { exact: true }).inputValue(), 'CASH-JOIN-84')
    await click('Save transaction'); await wait('transaction')
    if (!base) await screen('transaction').getByText('-£84.00', { exact: true }).waitFor()
    await capture('receipt-created-cash')
    if (!base) {
      await menu('Receipts'); await wait('receipts')
      await row('OfficeLab.*OL-1082'); await wait('receipt_ready_linked')
      await row('Linked transaction'); await wait('transaction')
      await screen('transaction').getByText('-£84.00', { exact: true }).waitFor()
      flows.push({ width, name: 'receipt create, evidence detour, exact cash reopen and committed association' })
    }

    await start('transaction_evidence')
    await click('Unlink receipt only'); await wait('transaction_evidence_unlinked')
    await menu('Receipts'); await wait('receipts')
    await row('OfficeLab.*OL-1082'); await wait('receipt_review')
    await page.getByLabel('Type', { exact: true }).selectOption('Credit note')
    await click('Mark ready'); await wait('receipt_ready_unlinked')
    await click('Create transaction'); await wait('transaction_new')
    await capture('credit-note-prefill')
    if (!base) {
      assert.equal(await page.getByLabel('Type', { exact: true }).inputValue(), 'Refund')
      await click('Save transaction'); await wait('transaction')
      await screen('transaction').getByText('£120.00', { exact: true }).first().waitFor()
      await capture('credit-note-cash', true)
      flows.push({ width, name: 'credit note prefills and commits a positive expense refund with retained evidence' })
    }

    await start('transaction_evidence')
    await click('Unlink receipt only'); await wait('transaction_evidence_unlinked')
    await menu('Receipts'); await wait('receipts')
    await row('OfficeLab.*OL-1082'); await wait('receipt_review')
    await click('Mark ready'); await wait('receipt_ready_unlinked')
    await click('Find matching transaction'); await wait('receipt_match')
    await capture('receipt-cash-candidates')
    await row('OfficeLab.*OL-1082'); await wait('receipt_match_confirm')
    await capture('receipt-cash-confirmation')
    await click('Choose another'); await wait('receipt_match')
    if (!base) {
      await click('Search other transactions'); await wait('transactions')
      await page.getByLabel('Search transactions', { exact: true }).fill('Harbour')
      await row('Harbour Cafe'); await wait('receipt_match_confirm')
      await click('Link receipt'); await wait('receipt_ready_linked')
      await row('Linked transaction'); await wait('harbour_transaction')
      await screen('harbour_transaction').getByText(/-£24\.60/).waitFor()
      await click('Manage receipt evidence'); await wait('transaction_evidence')
      await row('Harbour Cafe'); await wait('evidence_view')
      await capture('joined-harbour-original', true)
      await click('Return to details'); await wait('transaction_evidence')
      await click('Unlink receipt from Harbour Cafe'); await wait('transaction_evidence')
      assert.ok((await screen('transaction_evidence').innerText()).includes('OfficeLab'))
      flows.push({ width, name: 'choose existing cash, confirm selected Harbour, no new cash' })
    }

    await start('receipt_fx')
    await click('Mark ready in EUR'); await wait('receipt_fx_ready')
    if (!base) {
      await click('Create transaction'); await wait('transaction_new')
      assert.equal(await page.getByLabel('Payee or payer', { exact: true }).inputValue(), 'Eurotrain')
      assert.equal(await page.getByLabel('Account', { exact: true }).inputValue(), 'Euro account · EUR')
      await page.getByLabel('Amount · EUR', { exact: true }).fill('NaN')
      await click('Save transaction'); await wait('transaction_new')
      await page.getByRole('alert').filter({ hasText: 'valid amount' }).waitFor()
      await capture('eur-invalid-draft', true)
      await page.getByLabel('Amount · EUR', { exact: true }).fill('49.00')
      await back(); await wait('receipt_fx_ready')
      await click('Create transaction'); await wait('transaction_new')
      await click('Cancel transaction task'); await wait('receipt_fx_ready')
      await click('Create transaction'); await wait('transaction_new')
      await capture('eur-receipt-prefill', true)
      await click('Save transaction'); await wait('transaction')
      await screen('transaction').getByText('-€49.00', { exact: true }).waitFor()
      await capture('eur-receipt-cash', true)
      flows.push({ width, name: 'EUR receipt prefill, invalid correction, Cancel, repeat create and EUR cash' })
      await start('receipt_fx', false, true)
      await click('Mark ready in EUR'); await wait('receipt_fx_ready')
      await click('Create transaction'); await wait('transaction_new')
      await page.getByLabel('Amount · EUR', { exact: true }).fill('666.00')
      await page.evaluate(() => window.__fixtureHistoryBack())
      await wait('receipt_fx_ready')
      await click('Create transaction'); await wait('transaction_new')
      assert.equal(await page.getByLabel('Amount · EUR', { exact: true }).inputValue(), '49.00')
      await click('Cancel transaction task'); await wait('receipt_fx_ready')
      flows.push({ width, name: 'retained split/single navigation history Back retires only the receipt cash draft' })
    }

    await start('schedule')
    await click('View generated entries'); await wait('transactions')
    await capture('historical-rent-cash')
    if (!base) {
      assert.equal(await screen('transactions').getByText(/OfficeLab/).count(), 0)
      await row('Studio rent'); await wait('rent_transaction')
      await screen('rent_transaction').getByText(/£800\.00 expense/).waitFor()
      flows.push({ width, name: 'historical schedule retains rent ID and excludes unrelated cash' })
    }

    for (const alias of ['calendar_invoice_payment', 'calendar_power_payment', 'tag_studio_power_payment', 'calendar_refund']) {
      await start(alias)
      await capture(alias)
    }
    await start('transaction_new')
    await click('Manage receipt evidence'); await wait('new_transaction_evidence')
    await click('Choose existing receipt'); await wait('new_transaction_evidence_pick')
    if (!base) {
      for (const [id, filename] of [['office', 'OfficeLab.pdf'], ['office-email', 'OfficeLab-email.pdf']]) {
        const choice = page.locator(`[data-finance-node="cash-evidence-pick:${id}"]`)
        assert.equal(await choice.count(), 1)
        await choice.getByText(new RegExp(filename.replaceAll('.', '\\.'))).waitFor()
      }
    }
    await capture('new-evidence-picker')

    await start('transaction_new')
    await page.getByLabel('Payee or payer', { exact: true }).fill('Unsaved source cash')
    await click('Manage receipt evidence'); await wait('new_transaction_evidence')
    await click('Attach another original'); await wait('new_transaction_evidence_attach')
    await page.locator('input[type=file]').setInputFiles({ name: 'Unsaved-evidence.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64') })
    await page.getByText(/^Unsaved-evidence\.png ·/).waitFor()
    await page.getByText('Checking selected files…', { exact: true }).waitFor({ state: 'hidden' })
    await click('Attach original'); await wait('new_transaction_evidence')
    await capture('new-file-evidence-draft')
    if (!base) {
      await click('Return to transaction'); await wait('transaction_new')
      assert.equal(await page.getByLabel('Payee or payer', { exact: true }).inputValue(), 'Unsaved source cash')
      await click('Cancel transaction task'); await wait('transactions')
      await page.getByLabel('Search transactions', { exact: true }).fill('OfficeLab')
      await row('OfficeLab.*OL-1082'); await wait('transaction')
      await screen('transaction').getByText('-£120.00', { exact: true }).waitFor()
      assert.ok(!(await screen('transaction').innerText()).includes('Unsaved-evidence.png'))
      flows.push({ width, name: 'actual source attachment remains in an unsaved task; Cancel preserves original cash evidence' })
    }

    await start('refund')
    await click('Link refund'); await wait('credit_note')
    await page.getByRole('button', { name: /View linked refund/ }).click(); await wait('refund')
    await capture('credit-refund-allocation')
    if (!base) {
      await click('Delete cash entry'); await wait('transaction_delete')
      await click('Remove transaction'); await wait('transaction_delete')
      await page.getByRole('alert').filter({ hasText: 'allocations' }).waitFor()
      await capture('allocated-refund-delete-blocked', true)
      await click('Review allocation for CN-1082'); await wait('refund')
      await click('Remove refund allocation')
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
      await click('Remove refund allocation')
      await page.getByRole('dialog').getByRole('button', { name: 'Remove refund allocation', exact: true }).click()
      await click('Link refund'); await wait('credit_note')
      flows.push({ width, name: 'refund cash deletion guard, allocation review, Cancel, explicit unlink and relink' })
    }

    await start('reconcile_match')
    await page.getByRole('button', { name: /Review matching|Match remaining refund/ }).click()
    await wait('reconcile_ready')
    await click('Finish reconciliation')
    await wait('statement')
    await row('OfficeLab.*OL-1082'); await wait('transaction')
    await click('Edit transaction'); await wait('locked_transaction')
    await click('Record a later correction'); await wait('expense_correction')
    await page.getByLabel('Correction date', { exact: true }).fill('2026-11-09')
    await page.getByLabel(/Correct .*total/).fill('110.00')
    await page.getByLabel(/Reason/).fill('Correct by ten')
    if (!base) {
      await page.getByLabel('Correction date', { exact: true }).fill('2026-11-02')
      await click('Review expense correction'); await wait('expense_correction')
      await page.getByRole('alert').filter({ hasText: 'later date' }).waitFor()
      await capture('later-correction-invalid', true)
      await back(); await wait('locked_transaction')
      await click('Record a later correction'); await wait('expense_correction')
      await page.getByLabel('Correction date', { exact: true }).fill('2026-11-09')
      await page.getByLabel(/Correct .*total/).fill('110.00')
      await page.getByLabel(/Reason/).fill('Correct by ten')
    }
    await capture('later-correction-form')
    await click('Review expense correction'); await wait('expense_correction_review')
    await capture('later-correction-review')
    await click('Record linked correction'); await wait('expense_correction_done')
    await capture('later-correction-recorded')
    if (!base) {
      await click('View original entry'); await wait('transaction')
      await screen('transaction').getByText('-£120.00', { exact: true }).waitFor()
      await capture('original-later-correction', true)
      await row('Correct by ten'); await wait('transaction')
      await screen('transaction').getByText('£10.00', { exact: true }).waitFor()
      await capture('retained-correction-cash', true)
      await click('View original cash entry'); await wait('transaction')
      await screen('transaction').getByText('-£120.00', { exact: true }).waitFor()
      flows.push({ width, name: 'reconciled original preserved with separately inspectable £10 dated correction' })
    }

    await start('invoice_payment')
    if (!base) {
      await click('Delete cash entry'); await wait('transaction_delete')
      await click('Remove transaction'); await wait('transaction_delete')
      await page.getByRole('alert').filter({ hasText: 'allocations' }).waitFor()
      await capture('allocated-cash-delete-blocked', true)
      await click('Review allocation for INV-014'); await wait('invoice_payment')
    }
    await click('Remove payment allocation')
    await page.getByRole('dialog').getByRole('button', { name: 'Remove payment allocation', exact: true }).click()
    await wait('invoice_payment')
    if (!base) {
      await click('Delete cash entry'); await wait('transaction_delete')
      await click('Remove transaction'); await wait('transactions')
      await page.getByLabel('Search transactions', { exact: true }).fill('INV-014')
      assert.equal(await screen('transactions').getByText('Oak & Co · INV-014', { exact: true }).count(), 0)
      flows.push({ width, name: 'allocated cash deletion blocked, reviewed unlink, explicit deletion succeeds' })
      await page.evaluate(() => window.__financeFixtureRetireTeam('cash-joins-retirement'))
      await menu('Invoices'); await wait('invoices')
      await row('INV-014'); await wait('invoice')
      await screen('invoice').getByText(/£750.00/).first().waitFor()
      flows.push({ width, name: 'selected team retirement restores fresh domain state' })
      await start('transactions')
      await page.getByLabel('Search transactions', { exact: true }).fill('INV-013')
      await row('INV-013'); await wait('transaction')
      await click('Edit transaction'); await wait('transaction_edit')
      await page.getByLabel('Amount · GBP', { exact: true }).fill('0.29')
      await click('Save changes'); await wait('transaction')
      await menu('Invoices'); await wait('invoices')
      await row('INV-013'); await wait('invoice_overdue')
      await click('Record payment'); await wait('payment_new_013')
      await click('Inspect existing incoming transactions'); await wait('payment_pick_013')
      await row('INV-013'); await wait('payment_link_013')
      await click('Link existing payment'); await wait('invoice_013_paid')
      await screen('invoice_013_paid').getByText(/£299\.71/).first().waitFor()
      await capture('fractional-payment-capacity', true)
      flows.push({ width, name: 'existing £0.29 cash allocates once and leaves the invoice £299.71 due' })
    }
    await start('account_archive_confirm')
    await click('Archive account'); await wait('account_archived_done')
    await menu('Invoices'); await wait('invoices')
    await row('INV-013'); await wait('invoice_overdue')
    await click('Record payment'); await wait('payment_new_013')
    await capture('archived-account-payment-choices')
    if (!base) {
      const options = await page.getByLabel('Account', { exact: true }).locator('option').allTextContents()
      assert.ok(!options.includes('Main account · GBP'))
      assert.ok(options.includes('Reserve bank · GBP'))
      await page.getByLabel('Account', { exact: true }).selectOption('Reserve bank · GBP')
      await page.getByRole('button', { name: /^Review new/ }).click(); await wait('payment_review_013')
      await page.getByRole('button', { name: /^Create and link new/ }).click(); await wait('invoice_013_paid')
      await row('INV-013'); await wait('invoice_payment')
      await click('View account'); await wait('transaction')
      await screen('transaction').getByText('Reserve bank · GBP', { exact: true }).waitFor()
      flows.push({ width, name: 'archived Main is absent from new-payment choices; Reserve bank owns the new cash' })
    }
    if (!base) {
      await start('transaction_evidence')
      await click('Unlink receipt only'); await wait('transaction_evidence_unlinked')
      await menu('Transactions'); await wait('transactions')
      await click('Import a statement'); await wait('import_upload')
      await page.locator('input[type=file]').setInputFiles({ name: 'cash-evidence.csv', mimeType: 'text/csv',
        buffer: Buffer.from('Booking date,Amount,Description,Reference\n03/11/2026,-64.00,Studio Cleaners,NOV-cleaners') })
      await click('Preview file'); await wait('import_mapping')
      await click('Continue to review'); await wait('import_preview')
      await click('Fix invalid row'); await wait('import_errors')
      await page.getByLabel('Correct date', { exact: true }).fill('2026-11-06')
      await click('Apply correction to preview'); await wait('import_corrected')
      await click('Review 6 ready rows'); await wait('import_confirm_corrected')
      await click('Import 6 transactions'); await wait('import_result')
      await menu('Receipts'); await wait('receipts')
      await row('OfficeLab.*OL-1082'); await wait('receipt_review')
      await click('Mark ready'); await wait('receipt_ready_unlinked')
      await click('Find matching transaction'); await wait('receipt_match')
      await click('Search other transactions'); await wait('transactions')
      await page.getByLabel('Search transactions', { exact: true }).fill('Studio Cleaners')
      await row('Studio Cleaners'); await wait('receipt_match_confirm')
      await click('Link receipt'); await wait('receipt_ready_linked')
      await row('Linked transaction'); await wait('transaction')
      await page.getByRole('tab', { name: 'History', exact: true }).click(); await wait('transaction_history')
      await click('Open import batch'); await wait('import_result')
      await click('Undo this import'); await wait('import_undo')
      await capture('receipt-import-undo-review', true)
      await click('Remove 5 unchanged entries'); await wait('import_undo_result')
      await screen('import_undo_result').getByText(/^5 entries removed\. 1 entries retained\./).waitFor()
      await capture('receipt-import-undo-retained', true)
      await menu('Receipts'); await wait('receipts')
      await row('OfficeLab.*OL-1082'); await wait('receipt_ready_linked')
      await row('Linked transaction'); await wait('transaction')
      await screen('transaction').getByRole('heading', { name: 'Studio Cleaners', exact: true }).waitFor()
      flows.push({ width, name: 'receipt-linked imported cash and its evidence survive import Undo; five eligible rows retire' })
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(requests, [])
    await context.close()
  }
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
    await writeFile(resolve(output, 'failure.txt'), await currentPage.locator('body').innerText()).catch(() => {})
  }
  throw error
} finally {
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ base, revision,
    tree: git(['rev-parse', `${revision}^{tree}`]), dirty: Boolean(git(['status', '--porcelain', '--untracked-files=no'])),
    environment: { host: process.env.COMPUTERNAME, node: process.version, browser: await browser?.version(),
      port: ADMIN_PORT, locale: 'en-GB', theme: 'nessie' }, results, flows }, null, 2))
  await browser?.close()
  await server.close()
}
console.log(`Cash joins: ${results.length} captures, ${flows.length} flows, base=${base}, revision=${revision}`)
