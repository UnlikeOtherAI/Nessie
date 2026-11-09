import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the checkout')
await mkdir(output, { recursive: true })
const server = await startFinanceMockServer()
const browser = await launchBrowser()
const results = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const errors = [], requests = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const at = async id => {
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
    }
    const start = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`, { waitUntil: 'domcontentloaded' })
      await at(id)
    }
    const click = async (name, destination) => {
      await page.getByRole('button', { name, exact: true }).click()
      if (destination) await at(destination)
    }
    const menu = async (name, destination) => {
      if (width === 390) await click('Finance menu')
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
      await at(destination)
    }
    const capture = async name => {
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      results.push({ width, flow: name })
    }
    await start('receipts')
    await page.getByLabel('Search receipts', { exact: true }).fill('zz-no-entry')
    await page.getByText('No matching records.', { exact: true }).waitFor()
    await click('Clear search', 'receipts')
    await page.getByText('OfficeLab · OL-1082', { exact: true }).click()
    await at('receipt_review')
    await page.getByLabel('Supplier', { exact: true }).fill('OfficeLab reviewed correction')
    await click('Save changes', 'receipt_saved')
    await click('Continue reviewing', 'receipt_review')
    assert.equal(await page.getByLabel('Supplier', { exact: true }).inputValue(), 'OfficeLab reviewed correction')
    await menu('Receipts', 'receipts')
    await page.getByText('OfficeLab reviewed correction · OL-1082', { exact: true }).waitFor()
    await capture('receipt-saved-list')

    await start('intake')
    await click('Copy address', 'intake_copied')
    const selectedAddress = await page.getByLabel('Receipt address', { exact: true }).evaluate(input =>
      input === document.activeElement && input.selectionStart === 0 && input.selectionEnd === input.value.length)
    assert.equal(selectedAddress, true)
    await capture('address-selected')

    await start('receipt_source')
    const download = page.waitForEvent('download')
    await click('Download original')
    assert.match((await download).suggestedFilename(), /\.svg$/)
    await page.getByTestId('attachment-viewer').waitFor()
    await capture('local-original-viewer')
    await page.evaluate(() => window.__financeFixtureRetireTeam())
    await page.getByTestId('attachment-viewer').waitFor({ state: 'hidden' })

    await start('exchange_rate_edit')
    await click('Save rate', 'report_income')
    await page.getByText('£1,033.23', { exact: true }).waitFor()
    await capture('dated-rate-report')

    await start('category_new')
    await click('Save category', 'categories')
    await page.getByText('Expenses → Training', { exact: true }).click()
    await at('category_edit')
    assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'Training')
    await page.getByLabel('Name', { exact: true }).fill('Skills')
    await click('Save category', 'categories')
    await page.getByText('Expenses → Skills', { exact: true }).waitFor()
    await capture('category-saved-list')

    await start('invoice_new')
    await page.getByLabel('Notes', { exact: true }).fill('Please quote the invoice reference.')
    await click('Save draft', 'invoice_draft')
    await click('Preview', 'invoice_preview')
    await page.getByText('Please quote the invoice reference.', { exact: true }).waitFor()
    await capture('invoice-note-preview')
    assert.deepEqual(errors, [])
    assert.deepEqual(requests, [])
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ results }, null, 2))
  console.log(`Verified ${results.length} Finance state flows, including local-file team retirement`)
} finally {
  await browser.close()
  await server.close()
}
