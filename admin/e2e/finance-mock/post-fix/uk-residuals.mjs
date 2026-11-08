import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const base = process.env.FINANCE_UK_RESIDUAL_BASE === '1'
const baseline = '0aad0ca019'
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = base ? git('rev-parse', baseline) : git('rev-parse', 'HEAD')
const results = { revision, tree: git('rev-parse', revision + '^{tree}'), dirty: git('status', '--porcelain'),
  base, host: process.env.COMPUTERNAME, states: [], flows: [] }
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ cacheName: 'uk-residuals-' + (base ? 'before' : 'after'),
  immutableRevision: base ? revision : undefined })
let browser, active
try {
  const response = await fetch(ADMIN_URL + '/e2e/finance-mock/index.html')
  assert.ok(response.ok && (await response.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    console.log(`${base ? 'Baseline' : 'Final'} credit documents at ${width}`)
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage(), errors = [], requests = []
    active = page; page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const settled = () => page.evaluate(async () => {
      await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
      await document.fonts.ready
    })
    const ready = async id => { await screen(id).waitFor(); await settled() }
    const button = label => page.getByRole('button', { name: label, exact: true })
    const click = async (label, id) => { await button(label).click(); if (id) await ready(id) }
    const field = label => page.getByLabel(label, { exact: true })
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
      results.states.push({ name, width, path: await page.locator('main[data-pathname]').getAttribute('data-pathname') })
    }
    const openCredit = async () => {
      if (await button('Credit invoice').isVisible()) await click('Credit invoice', 'invoice_credit')
      else { await click('Credit or cancel', 'invoice_cancel'); await click('Prepare credit note', 'invoice_credit') }
    }


    await page.goto(ADMIN_URL + '/e2e/finance-mock/index.html?entry=menu&assistant=1')
    await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Invoices', exact: true }).click()
    await ready('invoices'); await click('New invoice', 'invoice_new')
    await field('Invoice reference').fill('UK-LINE-RETURN'); await field('Quantity').fill('4')
    await field('Unit price').fill('100.00')
    await click('Save draft', 'invoice_draft'); await click('Issue invoice', 'invoice_issue')
    await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice', exact: true }).click()
    await ready('invoice_issued'); await capture('invoice-line-readback')
    if (!base) {
      const text = await screen('invoice_issued').innerText()
      assert.match(text, /Unit price/); assert.match(text, /Tax treatment/)
      assert.match(text, /20% VAT/); assert.match(text, /Zero rated/)
      assert.ok(await screen('invoice_issued').locator('.finance-table tbody .finance-number').evaluateAll(nodes =>
        nodes.length > 0 && nodes.every(node => {
          const box = node.getBoundingClientRect()
          return box.width > 0 && box.left >= 0 && box.right <= innerWidth
        })), 'Every retained line amount stays within the visible viewport')
    }
    const initialData = await records(), id = initialData.business.selectedInvoiceId
    const original = structuredClone(initialData.business.invoices[id]), cash = structuredClone(initialData.movements)
    await openCredit(); await field('Credit amount · GBP').fill('120.00')
    await field('Reason').fill('Partial service return and one handbook')
    await page.getByRole('checkbox', { name: 'Tax breakdown reviewed', exact: true }).check()
    const line = (lineId, name) => screen('invoice_credit').locator('[id="finance-credit-'
      + (name === 'Net reduction' ? 'net' : name === 'Tax reduction' ? 'tax' : 'quantity')
      + (name === 'Quantity' || lineId !== 'design' ? ':' + lineId : '') + '"]')
    await line('design', 'Net reduction').fill('50.00'); await line('design', 'Tax reduction').fill('10.00')
    await line('handbook', 'Net reduction').fill('60.00')
    if (!base) { await line('design', 'Quantity').fill('0.5'); await line('handbook', 'Quantity').fill('1') }
    await field('Tax document format').selectOption('standard'); await field('Tax jurisdiction').selectOption('GB')
    await field('Buyer address').fill('London'); await field('Supply date').fill('2026-11-05')
    await field('Tax point').fill('2026-11-06')
    await page.getByRole('checkbox', { name: 'Domestic-currency tax reviewed', exact: true }).check()
    await field('Domestic tax currency').selectOption('EUR'); await field('Tax in domestic currency').fill('10.00')
    await field('Conversion date').fill('2026-11-06'); await field('Domestic units per document currency unit').fill('1')
    await field('Rate source').fill('Deliberate contradictory denomination')
    await click('Review credit note', base ? 'invoice_credit_review' : 'invoice_credit')
    await capture('domestic-currency-contradiction')
    if (base) await click('Edit credit', 'invoice_credit')
    else assert.equal(await field('Domestic tax currency').getAttribute('aria-invalid'), 'true')
    await field('Domestic tax currency').selectOption('GBP'); await capture('credit-quantity-editor')
    await click('Review credit note', 'invoice_credit_review'); await capture('credit-quantity-review')
    await click('Edit credit', 'invoice_credit')
    if (!base) assert.equal(await line('design', 'Quantity').inputValue(), '0.5')
    await click('Review credit note', 'invoice_credit_review'); await click('Confirm credit note', 'invoice')
    const first = Object.values((await records()).business.credits)[0]
    assert.deepEqual(first.original, original)
    if (!base) assert.deepEqual(first.lines, [{ originalLineId: 'design', creditedQuantity: '0.5', netMinor: -5000, taxMinor: -1000 },
      { originalLineId: 'handbook', creditedQuantity: '1', netMinor: -6000, taxMinor: 0 }])
    await openCredit(); await field('Credit amount · GBP').fill('1.00'); await field('Reason').fill('Further return')
    await page.getByRole('checkbox', { name: 'Tax breakdown reviewed', exact: true }).check()
    await line('design', 'Net reduction').fill('1.00')
    if (!base) {
      await line('handbook', 'Quantity').fill('0.1')
      await click('Review credit note', 'invoice_credit')
      assert.equal(await line('handbook', 'Quantity').getAttribute('aria-invalid'), 'true')
      await capture('credited-quantity-exhausted')
      await line('handbook', 'Quantity').fill('')
    }
    await field('Reason').fill('Monetary allowance without a goods return')
    await click('Review credit note', 'invoice_credit_review'); await click('Confirm credit note', 'invoice')
    await click('View credit CN-001', 'invoice_history'); await capture('credit-quantity-history')
    const data = await records(), docs = Object.values(data.business.credits)
    assert.equal(docs.length, 2); assert.deepEqual(docs[0], first); assert.deepEqual(data.movements, cash)
    assert.equal(docs[1].lines[0].creditedQuantity, undefined)
    assert.equal(docs[0].document.domesticCurrency, 'GBP')
    if (!base) assert.match(await screen('invoice_history').innerText(), /Credited quantity/)
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    results.flows.push({ width, result: base ? 'wrong same-currency denomination accepted; unit prices/treatments and credited quantities absent'
      : 'visible retained prices/treatments, wrong domestic denomination refusal, fractional returns, cumulative guard and monetary allowance' })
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
