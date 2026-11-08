import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const base = process.env.FINANCE_CREDIT_LINES_BASE === '1'
const baseline = '4a7fddeb67'
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = base ? git('rev-parse', baseline) : git('rev-parse', 'HEAD')
const results = { revision, tree: git('rev-parse', revision + '^{tree}'), dirty: git('status', '--porcelain'),
  base, host: process.env.COMPUTERNAME, states: [], flows: [] }
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ cacheName: 'credit-lines-' + (base ? 'before' : 'after'),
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
    await page.getByRole('navigation', { name: 'Finance', exact: true })
      .getByRole('link', { name: 'Invoices', exact: true }).click()
    await ready('invoices'); await click('New invoice', 'invoice_new')
    await field('Invoice reference').fill('MIXED-CREDIT')
    await field('Unit price').fill('100.00'); await field('Currency').selectOption('EUR')
    await click('Save draft', 'invoice_draft'); await click('Issue invoice', 'invoice_issue')
    await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice', exact: true }).click()
    await ready('invoice_issued')
    const initialData = await records(), id = initialData.business.selectedInvoiceId
    const original = structuredClone(initialData.business.invoices[id]), cash = structuredClone(initialData.movements)
    await openCredit(); await field(base ? 'Credit amount · GBP' : 'Credit amount · EUR').fill('120.00')
    await field('Reason').fill('Returned service and handbook')
    await page.getByRole('checkbox', { name: 'Tax breakdown reviewed', exact: true }).check()
    if (base) {
      await field('Net reduction').fill('110.00'); await field('Tax reduction').fill('10.00')
      await capture('credit-line-editor'); await click('Review credit note', 'invoice_credit_review')
      await capture('credit-line-review'); await click('Confirm credit note', 'invoice')
      await click('View credit CN-001', 'invoice_history'); await capture('credit-line-history')
    } else {
      const line = (lineId, name) => screen('invoice_credit').locator('[id="finance-credit-'
        + (name === 'Net reduction' ? 'net' : 'tax') + (lineId === 'design' ? '' : ':' + lineId) + '"]')
      await line('design', 'Net reduction').fill('50.00'); await line('design', 'Tax reduction').fill('10.00')
      await line('handbook', 'Net reduction').fill('60.00')
      await field('Tax document format').selectOption('standard'); await field('Tax jurisdiction').selectOption('CZ')
      await field('Seller legal name').fill('Correction Seller s.r.o.'); await field('Seller address').fill('Praha 1')
      await field('Seller tax registration').fill('CZ12345678'); await field('Buyer address').fill('London')
      await field('Supply date').fill('2026-11-05'); await field('Tax point').fill('2026-11-06')
      await click('Review credit note', 'invoice_credit')
      assert.equal(await page.getByRole('checkbox', { name: 'Domestic-currency tax reviewed', exact: true })
        .getAttribute('aria-invalid'), 'true')
      await capture('credit-tax-evidence-required')
      await page.getByRole('checkbox', { name: 'Domestic-currency tax reviewed', exact: true }).check()
      await field('Domestic tax currency').selectOption('CZK'); await field('Tax in domestic currency').fill('245.00')
      await field('Conversion date').fill('2026-11-06'); await field('Domestic units per document currency unit').fill('0')
      await field('Rate source').fill('Reviewed correction rate')
      await click('Review credit note', 'invoice_credit')
      assert.equal(await field('Domestic units per document currency unit').getAttribute('aria-invalid'), 'true')
      await capture('credit-tax-rate-invalid')
      await field('Domestic units per document currency unit').fill('24.5'); await capture('credit-line-editor')
      await click('Review credit note', 'invoice_credit_review'); await capture('credit-line-review')
      await click('Edit credit', 'invoice_credit')
      assert.equal(await field('Tax in domestic currency').inputValue(), '245.00')
      await click('Review credit note', 'invoice_credit_review'); await click('Confirm credit note', 'invoice')
      const first = Object.values((await records()).business.credits)[0]
      assert.deepEqual(first.lines, [{ originalLineId: 'design', netMinor: -5000, taxMinor: -1000 },
        { originalLineId: 'handbook', netMinor: -6000, taxMinor: 0 }])
      assert.equal(first.document.domesticTax, '245.00'); assert.equal(first.document.conversionRate, '24.5')
      assert.equal(first.document.originalReference, 'MIXED-CREDIT'); assert.deepEqual(first.original, original)
      await openCredit(); await field('Credit amount · EUR').fill('1.00'); await field('Reason').fill('Later reduction')
      await page.getByRole('checkbox', { name: 'Tax breakdown reviewed', exact: true }).check()
      await line('handbook', 'Net reduction').fill('1.00')
      await click('Review credit note', 'invoice_credit')
      assert.equal(await line('handbook', 'Net reduction').getAttribute('aria-invalid'), 'true')
      await capture('credit-line-overdrawn')
      await field('Credit amount · EUR').fill('30.00'); await line('handbook', 'Net reduction').fill('0.00')
      await line('design', 'Net reduction').fill('25.00'); await line('design', 'Tax reduction').fill('5.00')
      await click('Review credit note', 'invoice_credit_review')
      await click('Confirm credit note', 'invoice'); await click('View credit CN-001', 'invoice_history')
      await capture('credit-line-history')
      const data = await records(), docs = Object.values(data.business.credits)
      assert.equal(docs.length, 2); assert.deepEqual(docs[0], first); assert.deepEqual(data.movements, cash)
      assert.deepEqual(data.business.invoices[id].lines, original.lines)
      assert.match(await screen('invoice_history').innerText(), /Correction Seller s\.r\.o\./)
      assert.match(await screen('invoice_history').innerText(), /245\.00/)
    }
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    results.flows.push({ width, result: base ? 'aggregate reductions without line identity or credit tax evidence'
      : 'mixed-rate allocations, exhausted-line refusal, dated credit tax evidence, Edit, immutable readback and cash' })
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
