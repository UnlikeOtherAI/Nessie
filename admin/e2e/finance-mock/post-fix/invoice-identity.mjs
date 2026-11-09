import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const base = 'dd698b89b23f20b625c31f68298fd201045b7304'
const before = process.env.FINANCE_INVOICE_BASE === '1'
const root = process.env.FINANCE_EVIDENCE_DIR
if (!root) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const output = resolve(root, before ? 'before' : 'after')
await mkdir(output, { recursive: true })
const revision = before ? base : execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const tree = before ? execFileSync('git', ['rev-parse', base + '^{tree}'], { encoding: 'utf8' }).trim()
  : execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim()
const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()
const results = { revision, tree, dirty, before, environment: 'Maxis Windows; local Vite; headless Chrome; no API/DB', states: [], observations: [] }
const server = await startBusinessServer({ cacheName: 'invoice-identity-' + (before ? 'before' : 'after'),
  immutableRevision: before ? base : undefined })
let browser
try {
  const health = await fetch(ADMIN_URL + '/e2e/finance-mock/index.html')
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage(), errors = [], requests = []
    page.setDefaultTimeout(15000)
    page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => { errors.push(String(error)); console.error(String(error)) })
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const button = name => page.getByRole('button', { name, exact: true })
    const screen = id => page.locator('[data-finance-screen="' + id + '"]:not([inert] *)').filter({ visible: true })
    const ready = async id => {
      await screen(id).waitFor()
      await page.getByText('Loading page', { exact: true }).waitFor({ state: 'detached' })
      // Fixture settling is root-owned. Await the existing transition signal only.
      await page.evaluate(async () => {
        const { whenStackSettled } = await import('/src/navigation/transition-state.ts')
        await whenStackSettled()
      })
    }
    const capture = async name => {
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: resolve(output, name + '-' + width + '.png'), animations: 'disabled' })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name)
      const text = await page.locator('main').innerText()
      await writeFile(resolve(output, name + '-' + width + '.txt'), text)
      results.states.push({ width, name, path: await page.locator('main[data-pathname]').getAttribute('data-pathname') })
      console.log(width + ' ' + name)
    }
    const data = () => page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      let value
      updateFinanceMock(current => { value = structuredClone(current); return current })
      return value
    })
    const start = async () => {
      await page.goto(ADMIN_URL + '/e2e/finance-mock/index.html?assistant=1&entry=menu', { waitUntil: 'domcontentloaded' })
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Invoices', exact: true }).click()
      await ready('invoices')
    }
    const menu = async () => {
      if (width === 390) {
        await button('Finance menu').click()
        await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Invoices', exact: true }).click()
      } else await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Invoices', exact: true }).click()
      await ready('invoices')
    }
    const issue = async () => {
      await button('Save draft').click(); await ready('invoice_draft')
      await button('Issue invoice').click(); await ready('invoice_issue')
      await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice', exact: true }).click()
      await ready('invoice_issued')
    }
    try {
      await start()
      await button('New invoice').click(); await ready('invoice_new')
      await page.getByLabel('Invoice reference', { exact: true }).fill('JOB-A')
      await page.getByLabel('Notes', { exact: true }).fill('First retained job')
      await issue()
      const first = (await data()).records.business.selectedInvoiceId ?? 'inv015'
      const firstInvoice = structuredClone((await data()).records.business.invoices[first])
      await menu()
      await button('New invoice').click()
      if (before) {
        await ready('invoice_issued')
        await capture('second-new')
        results.observations.push({ width, finding: 'PF02-03', result: 'Second New resolves to issued inv015; no new record',
          ids: Object.keys((await data()).records.business.invoices) })
      } else {
        await ready('invoice_new')
        const second = (await data()).records.business.selectedInvoiceId
        assert.notEqual(first, second)
        await capture('second-new')
        await page.getByLabel('Invoice reference', { exact: true }).fill('INV-014')
        await button('Save draft').click()
        await page.getByRole('alert').filter({ hasText: 'This invoice reference is already used' }).waitFor()
        await capture('duplicate-reference')
        // Current WebMCP operates the actual field and button callbacks, including stale refs.
        await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
        const invoke = (name, input) => page.evaluate(([name, input]) => window.__financeNativeTools
          .get('nessie_site_agent.' + name).execute(input, { signal: new AbortController().signal }), [name, input])
        const inspected = await invoke('page_inspect', {})
        const reference = inspected.value.controls.find(control => control.name === 'Invoice reference' && control.operations.includes('fill'))
        assert.ok(reference)
        assert.equal((await invoke('page_fill', { fields: [{ ref: reference.ref, value: 'JOB-B' }] })).status, 'dispatched')
        await page.getByLabel('Notes', { exact: true }).fill('Second retained job')
        await page.getByLabel('Unit price', { exact: true }).fill('100.00')
        await button('Save draft').click(); await ready('invoice_draft')
        await capture('second-draft')
        await button('Edit draft').click(); await ready('invoice_new')
        assert.equal(await page.getByLabel('Notes', { exact: true }).inputValue(), 'Second retained job')
        await button('Discard changes').click()
        await button('Save draft').click(); await ready('invoice_draft')
        await button('Issue invoice').click(); await ready('invoice_issue')
        await page.getByRole('dialog').getByRole('button', { name: 'Keep as draft', exact: true }).click()
        await ready('invoice_draft')
        assert.equal((await data()).records.business.invoices[second].status, 'draft')
        await button('Issue invoice').click(); await ready('invoice_issue')
        await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice', exact: true }).click()
        await ready('invoice_issued')
        await capture('second-issued')
        assert.deepEqual((await data()).records.business.invoices[first], firstInvoice)
        await button('Record payment').first().click(); await ready('payment_new_015')
        await page.getByLabel('Amount received · GBP', { exact: true }).fill('0')
        await page.locator('[data-finance-node="button_1769"]').click()
        await page.getByRole('alert').waitFor()
        await capture('payment-invalid')
        await page.getByLabel('Amount received · GBP', { exact: true }).fill('180.00')
        await page.locator('[data-finance-node="button_1769"]').click()
        await ready('invoice_015_paid')
        assert.equal((await data()).records.business.allocations['new-payment_new_015-1'].recordId, second)
        await button('Credit invoice').click(); await ready('invoice_credit')
        await page.getByLabel('Credit amount · GBP', { exact: true }).fill('1000.00')
        await page.locator('[data-finance-node="button_1026"]').click()
        await page.getByRole('alert').waitFor()
        await capture('credit-invalid')
        await page.getByLabel('Credit amount · GBP', { exact: true }).fill('100.00')
        await page.getByLabel('Reason', { exact: true }).fill('Unused service')
        await page.locator('[data-finance-node="button_1026"]').click(); await ready('invoice_credit_review')
        await capture('partial-credit-review')
        await page.locator('[data-finance-node="button_1775"]').click(); await ready('invoice_credit')
        assert.equal(Object.values((await data()).records.business.credits).filter(doc => doc.invoiceId === second)
          .length, 0)
        await page.locator('[data-finance-node="button_1026"]').click(); await ready('invoice_credit_review')
        await page.locator('[data-finance-node="button_1774"]').click(); await ready('invoice')
        assert.equal(Object.values((await data()).records.business.credits).find(doc => doc
          .invoiceId === second)?.totalMinor, -10000)
        assert.equal(Object.values((await data()).records.business.credits).filter(doc => doc.invoiceId === first)
          .length, 0)
        await capture('paid-partial-credit')
        await button('View invoice history').click(); await ready('invoice_history')
        assert.match(await screen('invoice_history').innerText(), /Unused service/)
        await capture('invoice-history')
        await menu()
        await page.getByLabel('Search invoices', { exact: true }).fill('JOB-A')
        await page.getByRole('button', { name: /JOB-A · Oak & Co/ }).click()
        await ready('invoice_issued')
        assert.deepEqual((await data()).records.business.invoices[first], firstInvoice)
        await capture('first-reopened')
        results.observations.push({ width, first, second, result: 'Distinct retained issued records, isolated payment/credit, recoverable clash and cancellation' })
      }
      // Matching paid seed state demonstrates the changed partial-credit doorway.
      await start()
      await page.getByLabel('Search invoices', { exact: true }).fill('INV-014')
      await page.getByRole('button', { name: /INV-014 · Oak & Co/ }).click(); await ready('invoice')
      await button('Record payment').first().click(); await ready('payment_new')
      await button('Record a new incoming payment').click(); await ready('payment_create')
      await page.locator('[data-finance-node="button_1894"]').click(); await ready('invoice')
      await capture('paid-credit-doorway')
      await page.locator('[data-finance-node="button_3290"]').click()
      await ready(before ? 'paid_invoice_credit' : 'invoice_credit')
      await capture('paid-credit-editor')
      results.observations.push({ width, finding: 'PF02-04', result: before ? 'Paid seed offers full credit only' : 'Paid seed offers amount and reason editor' })
      assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    } catch (error) {
      await page.screenshot({ path: resolve(output, 'failure-' + width + '.png') })
      await writeFile(resolve(output, 'failure-' + width + '.txt'), await page.locator('body').innerText())
      throw error
    } finally { await context.close() }
  }
  results.outcome = before ? 'Actual-base observations only; not product acceptance' : 'Focused browser acceptance passed'
} finally {
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  await browser?.close()
  await server.close()
}
