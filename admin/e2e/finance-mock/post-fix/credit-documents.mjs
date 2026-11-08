import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const base = process.env.FINANCE_CREDIT_BASE === '1'
const baseline = '7a47a1c364'
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = base ? git('rev-parse', baseline) : git('rev-parse', 'HEAD')
const results = { revision, tree: git('rev-parse', revision + '^{tree}'), dirty: git('status', '--porcelain'),
  base, host: process.env.COMPUTERNAME, states: [], flows: [] }
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ cacheName: 'credit-documents-' + (base ? 'before' : 'after'),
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
    await ready('invoices'); await field('Search invoices').fill('INV-014')
    await page.getByRole('button', { name: /INV-014 · Oak & Co/ }).click(); await ready('invoice')
    const original = structuredClone((await records()).business.invoices.inv014)
    const cash = structuredClone((await records()).movements)
    await openCredit()
    await field('Credit amount · GBP').fill('120.00'); await field('Reason').fill('Returned service')
    if (!base) {
      await field('Credit reference').fill('INV-014')
      await field('Correction date').fill('2026-10-31')
      await page.getByRole('checkbox', { name: 'Tax breakdown reviewed', exact: true }).check()
      await field('Net reduction').fill('100.00'); await field('Tax reduction').fill('19.00')
      await click('Review credit note', 'invoice_credit')
      assert.equal(await field('Credit reference').getAttribute('aria-invalid'), 'true')
      assert.equal(await field('Correction date').getAttribute('aria-invalid'), 'true')
      assert.equal(await field('Tax reduction').getAttribute('aria-invalid'), 'true')
      await capture('invalid-credit-document')
      await field('Credit reference').fill('COR-001'); await field('Correction date').fill('2026-11-08')
      await field('Tax reduction').fill('20.00'); await field('Supporting receipt (optional)').selectOption('office')
    }
    await click('Review credit note', 'invoice_credit_review'); await capture('reviewed-credit')
    if (!base) {
      await click('Edit credit', 'invoice_credit')
      assert.equal(await field('Credit reference').inputValue(), 'COR-001')
      await click('Review credit note', 'invoice_credit_review')
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
      await ready('invoice_credit')
      assert.equal(await field('Credit reference').inputValue(), 'COR-001')
      await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
      await ready('invoice_cancel')
      await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
      await ready('invoice'); assert.deepEqual((await records()).business.credits, {})
      await openCredit(); await field('Credit amount · GBP').fill('120.00')
      await field('Reason').fill('Returned service'); await field('Credit reference').fill('COR-001')
      await field('Correction date').fill('2026-11-08')
      await page.getByRole('checkbox', { name: 'Tax breakdown reviewed', exact: true }).check()
      await field('Net reduction').fill('100.00'); await field('Tax reduction').fill('20.00')
      await field('Supporting receipt (optional)').selectOption('office')
      await click('Review credit note', 'invoice_credit_review')
    }
    await click('Confirm credit note', 'invoice'); await capture('first-credit-recorded')
    if (!base) {
      const first = Object.values((await records()).business.credits)[0]
      assert.deepEqual([first.netMinor, first.taxMinor, first.totalMinor], [-10000, -2000, -12000])
      assert.deepEqual(first.original, original)
      await openCredit(); await field('Credit amount · GBP').fill('60.00')
      await field('Reason').fill('Later agreed reduction')
      assert.equal(await field('Credit reference').inputValue(), 'CN-002')
      assert.equal(await page.getByRole('checkbox', { name: 'Tax breakdown reviewed', exact: true }).isChecked(), false)
      await click('Review credit note', 'invoice_credit_review'); await capture('pending-tax-credit')
      await click('Confirm credit note', 'invoice')
      await click('View credit COR-001', 'invoice_history')
      const data = await records(), docs = Object.values(data.business.credits)
      assert.equal(docs.length, 2); assert.equal(docs[1].taxReview, 'pending')
      assert.deepEqual(docs[0], first); assert.deepEqual(data.movements, cash)
      assert.deepEqual(data.business.invoices.inv014.lines, original.lines)
      await page.getByRole('heading', { name: 'COR-001', exact: true }).waitFor()
      await page.getByRole('heading', { name: 'CN-002', exact: true }).waitFor()
    } else await click('View invoice history', 'invoice_history')
    await capture('credit-history')
    if (!base) {
      await click('Open supporting receipt', 'receipt_source')
      const source = (await records()).receipts.intake.sourceView
      assert.equal(source.receiptId, 'office'); assert.equal(source.sourceId, 'office-original')
      assert.equal(source.returnRoute, 'invoice_history?invoice=inv014')
      await capture('credit-supporting-source')
      await click('Return to details', 'invoice_history')
      assert.deepEqual((await records()).movements, cash)
    }
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    results.flows.push({ width, result: base ? 'one scalar credit; no numbered document readback'
      : 'validation, Edit/Cancel, two signed documents, immutable original/cash, explicit pending tax readback' })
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
