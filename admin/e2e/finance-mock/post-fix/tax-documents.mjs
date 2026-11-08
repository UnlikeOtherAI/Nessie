import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const base = process.env.FINANCE_TAX_BASE === '1', output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = base ? git('rev-parse', '4954d50761') : git('rev-parse', 'HEAD')
const results = { revision, tree: git('rev-parse', revision + '^{tree}'), dirty: git('status', '--porcelain'),
  base, host: process.env.COMPUTERNAME, states: [], flows: [] }
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ cacheName: 'tax-documents-' + (base ? 'before' : 'after'),
  immutableRevision: base ? revision : undefined })
let browser, active
try {
  const response = await fetch(ADMIN_URL + '/e2e/finance-mock/index.html')
  assert.ok(response.ok && (await response.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    console.log(`${base ? 'Baseline' : 'Final'} tax documents at ${width}`)
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage(), errors = [], requests = []
    active = page; page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const settled = () => page.evaluate(async () => {
      await (await import('/src/navigation/transition-state.ts')).whenStackSettled(); await document.fonts.ready
    })
    const ready = async id => { await screen(id).waitFor(); await settled() }
    const button = name => page.getByRole('button', { name, exact: typeof name === 'string' })
    const click = async (name, id) => { await button(name).click(); if (id) await ready(id) }
    const field = name => page.getByLabel(name, { exact: true })
    const records = () => page.evaluate(async () => {
      let value
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      updateFinanceMock(current => { value = structuredClone(current.records); return current })
      return value
    })
    const capture = async name => {
      await settled(); await page.mouse.move(0, 0)
      const scroll = page.locator('.admin-page-body:visible, [role="dialog"] .overflow-y-auto:visible')
      await scroll.evaluateAll(items => items.forEach(item => { item.scrollTop = 0 }))
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      await scroll.evaluateAll(items => items.forEach(item => { item.scrollTop = item.scrollHeight }))
      await page.screenshot({ path: resolve(output, `${name}-lower-${width}.png`), animations: 'disabled' })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      results.states.push({ name, width, text: await page.locator('main').innerText() })
    }
    const menu = async name => {
      if (width === 390 && !await page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) {
        await click('Finance menu'); await settled()
      }
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
      await ready(name.toLowerCase())
    }
    await page.goto(ADMIN_URL + '/e2e/finance-mock/index.html?entry=menu&assistant=1')
    await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Invoices', exact: true }).click()
    await ready('invoices'); await click('New invoice', 'invoice_new')
    await field('Unit price').fill('100.00'); await field('Currency').selectOption('EUR')
    if (!base) {
      await field('Tax treatment').selectOption('21% VAT')
      await field('Tax document format').selectOption('standard'); await field('Tax jurisdiction').selectOption('CZ')
      await field('Seller legal name').fill('Reviewed Seller s.r.o.'); await field('Seller address').fill('Praha 1')
      await field('Seller tax registration').fill('CZ12345678')
      await field('Supply date').fill('2026-11-02'); await field('Tax point').fill('2026-11-03')
      await click('Save draft', 'invoice_new')
      assert.equal(await field('Buyer address').getAttribute('aria-invalid'), 'true')
      await capture('tax-context-invalid')
      await field('Buyer address').fill('20 Client Street, London')
      await page.getByRole('checkbox', { name: 'Domestic-currency tax reviewed', exact: true }).check()
      await field('Domestic tax currency').selectOption('CZK'); await field('Tax in domestic currency').fill('514.50')
      await field('Conversion date').fill('2026-11-03'); await field('Domestic units per document currency unit').fill('0')
      await field('Rate source').fill('Reviewed rate on 3 November')
      await click('Save draft', 'invoice_new')
      assert.equal(await field('Domestic units per document currency unit').getAttribute('aria-invalid'), 'true')
      await capture('tax-rate-invalid')
      await field('Domestic units per document currency unit').fill('24.5')
      await field('Received date (optional)').fill('2026-11-05'); await field('Tax period (optional)').fill('2026-11')
    }
    await capture('invoice-tax-editor')
    await click(/^Preview(?: invoice)?$/, 'invoice_preview'); await capture('invoice-tax-preview')
    if (!base) {
      const text = await screen('invoice_preview').innerText()
      assert.match(text, /Reviewed Seller s\.r\.o\./); assert.match(text, /514\.50/)
      assert.match(text, /2026-11-02/); assert.match(text, /2026-11-03/)
    }
    await click('Return to invoice', 'invoice_draft'); await click('Edit draft', 'invoice_new')
    if (!base) assert.equal(await field('Buyer address').inputValue(), '20 Client Street, London')
    await click('Save draft', 'invoice_draft'); await click('Issue invoice', 'invoice_issue')
    if (!base) assert.match(await page.getByRole('dialog').innerText(), /514\.50/)
    await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice', exact: true }).click()
    await ready('invoice_issued'); await capture('invoice-tax-issued')
    if (!base) {
      const b = (await records()).business, saved = b.invoices[b.selectedInvoiceId]
      assert.equal(saved.document.domesticCurrency, 'CZK'); assert.equal(saved.document.domesticTax, '514.50')
      assert.equal(saved.document.conversionRate, '24.5'); assert.equal(saved.lines[0].tax, '21% VAT')
    }
    await menu('Receipts'); await click('Add receipt manually', 'receipt_manual')
    const control = id => screen('receipt_manual').locator(`[data-finance-node="${id}"]`).locator('input, select')
    await control('input_307').fill('Reviewed shop'); await control('input_308').fill('CREDIT-TAX')
    await control('input_312').fill('100.00'); await control('input_313').fill('20.00')
    await control('input_314').fill('120.00'); await control('select_306').selectOption('Credit note')
    if (!base) {
      await field('Tax document format').selectOption('other'); await field('Tax jurisdiction').selectOption('GB')
      await field('Original receipt (optional)').selectOption('office')
      assert.equal(await field('Original document reference').inputValue(), 'OL-1082')
      await field('Supply date').fill('2026-11-01'); await field('Tax point').fill('2026-11-02')
    }
    await capture('receipt-tax-editor'); await click('Save for review', 'receipt_saved')
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click(); await settled()
    await menu('Receipts'); await field('Search receipts').fill('CREDIT-TAX')
    await page.getByRole('button', { name: /CREDIT-TAX/ }).click(); await ready('receipt_review')
    await click('Mark ready', 'receipt_ready_unlinked'); await capture('receipt-tax-ready')
    if (!base) {
      const saved = Object.values((await records()).receipts.byId).find(item => item.values.reference === 'CREDIT-TAX')
      assert.equal(saved.document.originalDocument.reference, 'OL-1082')
      assert.equal(saved.document.originalDocument.total, '120.00')
      await click('Edit receipt', 'receipt_edit_ready'); await field('Seller address').fill('Discard this address')
      await click('Cancel', 'receipt_ready_unlinked')
      const current = (await records()).receipts.byId[saved.id]
      assert.deepEqual(current.document, saved.document)
    }
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    results.flows.push({ width, result: base ? 'old fixed invoice rates; no structured party/date/domestic tax review'
      : 'explicit rate; invalid party/rate recovery; preview/save/issue; linked original receipt; edit/Cancel' })
    await context.close()
  }
  results.outcome = base ? 'baseline observations' : 'acceptance passed'
} catch (error) {
  if (active) {
    await active.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await active.locator('body').innerText()}`).catch(() => {})
  }
  throw error
} finally {
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  await browser?.close(); await server.close()
}
