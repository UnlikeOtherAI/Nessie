import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const base = process.env.FINANCE_RESIDUAL_BASE === '1', baseline = 'd0f090f852'
const documents = process.env.FINANCE_RESIDUAL_DOCUMENTS === '1'
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = git('rev-parse', base ? baseline : 'HEAD')
const results = { revision, tree: git('rev-parse', revision + '^{tree}'), dirty: git('status', '--porcelain'),
  base, host: process.env.COMPUTERNAME, states: [], flows: [] }
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ cacheName: 'final-residual-' + (base ? 'before' : 'after'),
  immutableRevision: base ? revision : undefined })
let browser, active
try {
  const response = await fetch(ADMIN_URL + '/e2e/finance-mock/index.html')
  assert.ok(response.ok && (await response.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', acceptDownloads: true })
    const page = active = await context.newPage(), errors = [], requests = []
    page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('dialog', dialog => dialog.accept()) // Explicit fixture resets below retire deliberately unsaved editor drafts.
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const settled = () => page.evaluate(async () => {
      await (await import('/src/navigation/transition-state.ts')).whenStackSettled(); await document.fonts.ready
    })
    const ready = async id => { await screen(id).waitFor(); await settled() }
    const button = name => page.getByRole('button', { name, exact: true })
    const click = async (name, id) => { await button(name).click(); if (id) await ready(id) }
    const field = name => (['Records', 'File format', 'Columns'].includes(name) ? screen('agent_export') : page)
      .getByLabel(name, { exact: true })
    const node = id => page.locator(`[data-finance-screen]:not([inert] *) #finance-${id}`).filter({ visible: true })
    const records = () => page.evaluate(async () => {
      let value
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      updateFinanceMock(current => { value = structuredClone(current.records); return current }); return value
    })
    const reset = async () => {
      await page.goto(ADMIN_URL + '/e2e/finance-mock/index.html?entry=menu&assistant=1')
      await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor({ state: 'attached' }); await settled()
    }
    const menu = async name => {
      const nav = page.getByRole('navigation', { name: 'Finance', exact: true })
      if (!await nav.isVisible()) await click('Finance menu')
      await nav.getByRole('link', { name, exact: true }).click()
      await ready(name === 'Scheduled entries' ? 'schedules' : name.toLowerCase())
    }
    const capture = async name => {
      await settled(); await page.mouse.move(0, 0)
      const scroll = page.locator('.admin-page-body:visible, [role="dialog"] .overflow-y-auto:visible')
      await scroll.evaluateAll(items => items.forEach(item => { item.scrollTop = 0 }))
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      await scroll.evaluateAll(items => items.forEach(item => { item.scrollTop = item.scrollHeight }))
      await page.screenshot({ path: resolve(output, `${name}-lower-${width}.png`), animations: 'disabled' })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      results.states.push({ name, width })
    }
    const download = async name => {
      const pending = page.waitForEvent('download'); await click('Download file')
      const item = await pending, path = resolve(output, `${name}-${width}-${item.suggestedFilename()}`)
      await item.saveAs(path); await ready('agent_file_downloaded'); return (await readFile(path, 'utf8')).replace(/^\uFEFF/, '')
    }
    if (documents) {
      await reset(); await menu('Invoices'); await field('Search invoices').fill('INV-014')
      await page.getByRole('button', { name: /INV-014 · Oak & Co/ }).click(); await ready('invoice')
      if (await button('Credit invoice').isVisible()) await click('Credit invoice', 'invoice_credit')
      else { await click('Credit or cancel', 'invoice_cancel'); await click('Prepare credit note', 'invoice_credit') }
      await field('Credit amount · GBP').fill('10.00'); await field('Reason').fill('Agreed allowance')
      await field('Credit reference').fill('INV-016'); await click('Review credit note', 'invoice_credit_review')
      await click('Confirm credit note', 'invoice'); await menu('Invoices'); await click('New invoice', 'invoice_new')
      assert.equal(await field('Invoice reference').inputValue(), base ? 'INV-016' : 'INV-017')
      await capture('reference-candidate')
      await field('Invoice reference').fill('INV-016'); await click('Save draft', base ? 'invoice_draft' : 'invoice_new')
      if (!base) {
        await page.getByRole('alert').filter({ hasText: 'This invoice reference is already used' }).waitFor()
        assert.equal(await field('Invoice reference').inputValue(), 'INV-016')
      }
      await capture('reference-collision')
      if (!base) {
        await field('Invoice reference').fill('UNIQUE-017'); await click('Save draft', 'invoice_draft')
        const saved = await records(); assert.equal(saved.business.invoices[saved.business.selectedInvoiceId].reference, 'UNIQUE-017')
      }
      results.flows.push({ width, flow: 'credit-first numbering, duplicate invoice rejection and editable save recovery' })

      await reset(); await menu('Transactions'); await field('Search transactions').fill('OL-1082')
      await page.getByRole('button', { name: /OfficeLab · OL-1082/ }).first().click(); await ready('transaction')
      await click('Manage receipt evidence', 'transaction_evidence')
      await click('Unlink receipt only', 'transaction_evidence_unlinked')
      await page.keyboard.press('Escape'); await ready('transaction_evidence')
      await click('Return to transaction', 'transaction_edit'); await click('Cancel', 'transaction')
      await menu('Reports'); await click('Ask agent for a report or export', 'agent_export')
      await field('Records').selectOption('Accountant handoff'); await field('File format').selectOption('JSON')
      await click('Create file', 'agent_export_done'); await click('Preview file', 'agent_file')
      const data = JSON.parse(await download('unlinked-handoff'))
      const source = data.report.sources.find(row => row.movementId === 'office')
      assert.deepEqual(source.receiptIds, base ? ['office'] : [])
      assert.equal(data.receipts.find(row => row.id === 'office').movementId, undefined)
      results.flows.push({ width, flow: 'ordinary evidence unlink followed by current report/handoff joins' })

      await reset(); await menu('Preferences'); await page.getByRole('button', { name: /^Reporting / }).click()
      await ready('reporting_preferences'); await click('Open account language', 'account_locale')
      await screen('account_locale').getByRole('combobox').selectOption('cs')
      await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
      await ready('reporting_preferences'); await page.waitForFunction(() => document.documentElement.lang === 'cs')
      await click('Review exchange rates', 'exchange_rates'); await click('Add or correct a dated rate', 'exchange_rate_edit')
      await field('From currency').selectOption('GBP'); await field('To currency').selectOption('CZK')
      const rate = field(base ? 'Rate: 1 GBP in CZK' : 'Kurz: 1 GBP v CZK')
      await rate.fill('29.125'); await field('Rate date').fill('2026-11-09'); await field('Source or note').fill('Reviewed pair')
      await capture('czech-rate-direction'); await click('Save rate', 'exchange_rates')
      assert.ok((await records()).rates.some(row => row.from === 'GBP' && row.to === 'CZK' && row.rate === '29.125'))
      results.flows.push({ width, flow: 'ordinary language settings, localized rate direction and dated pair save' })
    } else {
    await reset(); await menu('Accounts'); await click('New account', 'account_new')
    await field('Name').fill('Reserve bank'); await field('Opening balance').fill('0.00')
    await field('Balance date').fill('2026-11-01'); await click('Create account', 'account')
    const newId = (await records()).ledger.selectedAccountId
    await menu('Transactions'); await click('New transaction', 'transaction_new')
    await node('select_619').selectOption(base ? 'Reserve bank · GBP' : newId)
    await field('Payee or payer').fill('Chosen reserve purchase'); await node('input_621').fill('10.00')
    await node('input_622').fill('2026-11-08'); await capture('duplicate-account-choice')
    await click('Save transaction', 'transaction')
    let retained = await records()
    assert.equal(retained.movements[retained.ledger.selectedMovementId].accountId, base ? 'reserve' : newId)
    await capture('duplicate-account-posted')
    await click('Edit transaction', 'transaction_edit'); await node('select_642').selectOption(base ? 'Reserve bank · GBP' : newId)
    await capture('duplicate-account-edit'); await click('Save changes', 'transaction')
    results.flows.push({ width, flow: 'same-name account create, select, cash commit and edit', result: base ? 'wrong seed ID' : newId })

    await reset(); await menu('Transactions'); await click('New transaction', 'transaction_new')
    await click('Use template', 'templates')
    await page.locator('[data-finance-node="finance-template-edit-topup"] button, button[data-finance-node="finance-template-edit-topup"]').click()
    await ready('template_transfer'); await field('To').selectOption('reserve')
    await click('Use transfer template', 'transaction_new')
    await node('input_621').fill('100.00'); await node('input_622').fill('2026-11-08')
    await click('Continue to transfer', 'transfer_new'); await capture('template-transfer-destination')
    assert.equal((await records()).ledger.transferReview.toId, base ? 'card' : 'reserve')
    await click('Review transfer', 'transfer_confirm'); await click('Record transfer', 'transfer')
    retained = await records()
    assert.equal(retained.ledger.transfers[retained.ledger.selectedTransferId].toId, base ? 'card' : 'reserve')
    await capture('template-transfer-posted')
    results.flows.push({ width, flow: 'transfer template from ordinary transaction through review and atomic commit' })

    await reset(); await menu('Accounts'); await page.getByRole('button', { name: /Main account/ }).first().click()
    await ready('account'); await click('Edit account', 'account_edit'); await click('Archive account', 'account_archive')
    await click('Choose replacement for Studio rent', 'account_archive_replace')
    await field('Replacement account').selectOption(base ? 'Reserve bank · GBP' : 'reserve')
    await click('Review archive', 'account_archive_confirm'); await capture('archive-replacement-review')
    const cash = (await records()).movements
    await click('Archive account', 'account_archived_done'); await capture('archive-replacement-result')
    retained = await records(); assert.equal(retained.ledger.accounts.main.archived, true)
    assert.equal(retained.settings.schedules.rent.accountId, base ? 'main' : 'reserve'); assert.deepEqual(retained.movements, cash)
    results.flows.push({ width, flow: 'archive commits canonical future schedule replacement and preserves cash' })

    await reset(); await menu('Reports'); await click('Ask agent for a report or export', 'agent_export')
    await click('Cancel', 'reports') // First capture November, then change the selected period.
    await field('From').fill('2026-12-01'); await field('To').fill('2026-12-31')
    await click('Ask agent for a report or export', 'agent_export')
    await field('Records').selectOption('Accountant handoff'); await field('File format').selectOption('JSON')
    await click('Create file', 'agent_export_done'); await click('Preview file', 'agent_file'); await capture('december-handoff-preview')
    const handoff = JSON.parse(await download('december-handoff'))
    assert.equal(handoff.scope.from, base ? '2026-11-01' : '2026-12-01')
    if (!base) {
      assert.ok(handoff.supplierObligations.some(row => row.id === 'sp224'))
      assert.ok(handoff.supplierObligations.some(row => row.id === 'cn1082' && row.originalReceiptId === 'office'))
      for (const row of handoff.report.balances) {
        assert.ok(handoff.accounts.some(account => account.id === row.accountId))
        for (const source of row.movements) assert.ok(handoff.movements.some(movement => movement.id === source
          .movementId))
      }
    }
    await click('Return to result', 'agent_export_done'); await click('Request another file', 'agent_export')
    await field('File format').selectOption('CSV'); await click('Create file', 'agent_export_done')
    await click('Preview file', 'agent_file'); const csv = await download('december-handoff-csv')
    assert.match(csv, base ? /2026-11-01/ : /2026-12-01/)
    if (!base) { assert.match(csv, /supplierObligations/); assert.match(csv, /CN-1082/) }
    results.flows.push({ width, flow: 'changed report period and joined JSON/CSV actual downloads with relationship closure' })

    await reset(); await menu('Receipts'); await click('Add receipt manually', 'receipt_manual')
    await node('input_307').fill('Final credit supplier'); await node('input_308').fill('FINAL-CREDIT')
    await node('select_306').selectOption('Credit note'); await node('input_312').fill('10.00')
    await node('input_313').fill('2.00'); await node('input_314').fill('12.00')
    await click('Save for review', 'receipt_saved'); await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
    await menu('Receipts'); await field('Search receipts').fill('FINAL-CREDIT')
    await page.getByRole('button', { name: /FINAL-CREDIT/ }).click(); await ready('receipt_review')
    await click('Mark ready', 'receipt_ready_unlinked'); await menu('Reports')
    await click('Ask agent for a report or export', 'agent_export')
    await field('Records').selectOption('Ready receipts matching this filter'); await field('File format').selectOption('JSON')
    await click('Create file', 'agent_export_done'); await click('Preview file', 'agent_file')
    await capture('receipt-credit-preview')
    if (!base) {
      await screen('agent_file').getByText('-12.00', { exact: true }).waitFor()
      await screen('agent_file').getByText(/^Credit note ·/).waitFor()
      assert.equal(await screen('agent_file').getByText(/manual-1|revision 2/).count(), 0)
      const tableGeometry = await screen('agent_file').locator('table').last().evaluate(table => {
        const viewport = table.closest('.admin-expandable-table__viewport') ?? table.parentElement
        const bounds = viewport.getBoundingClientRect(), heading = table.querySelector('thead')
        const cells = [...table.querySelectorAll('tbody td'),
          ...heading.getBoundingClientRect().height > 1 ? table.querySelectorAll('thead th') : []]
        const clipped = cells.flatMap(cell => {
          const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT), texts = []
          while (walker.nextNode()) {
            const text = walker.currentNode
            if (!text.textContent.trim()) continue
            const range = document.createRange(); range.selectNodeContents(text)
            for (const rect of range.getClientRects()) if (rect.width > 0
              && (rect.right > bounds.right + 1 || rect.left < bounds.left - 1)) texts.push(text.textContent)
          }
          return texts
        })
        return { clipped, scrollWidth: table.scrollWidth, viewportWidth: viewport.clientWidth }
      })
      assert.deepEqual(tableGeometry.clipped, [], 'Every export heading and value is visible')
      results.flows.push({ width, flow: 'export heading/value geometry', tableGeometry })
    }
    const receiptFile = JSON.parse(await download('receipt-credit'))
    assert.equal(receiptFile.rows.find(row => row.values.reference === 'FINAL-CREDIT').documentSign, -1)
    results.flows.push({ width, flow: 'purchase credit creation, ready, signed file preview and matching JSON bytes' })
    }
    assert.deepEqual(errors, []); assert.deepEqual(requests, []); await context.close()
  }
  results.outcome = base ? 'baseline defects reproduced' : 'acceptance passed'
} catch (error) {
  if (active && !active.isClosed()) {
    await active.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await active.locator('body').innerText()}`).catch(() => {})
  }
  throw error
} finally {
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  await browser?.close(); await server.close()
}
