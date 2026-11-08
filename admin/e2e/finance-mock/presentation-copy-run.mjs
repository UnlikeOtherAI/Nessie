import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'

// Local-only regression and matching before/after evidence; never invoked by CI.
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the checkout')
const baseline = process.env.FINANCE_COPY_BASE === '1'
await mkdir(output, { recursive: true })
const screens = ['overview', 'upload', 'intake', 'invoice_new', 'invoice_preview', 'agent_file',
  'agent_file_downloaded', 'card_payment_recorded', 'damaged_manual', 'locked_manual',
  'old_cash_account', 'payables', 'retail_capture', 'new_transaction_evidence_attach', 'import_mapping']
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
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html`, { timeout: 180_000 })
    await page.getByRole('navigation', { name: 'Main navigation', exact: true })
      .getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true }).click()
    const menu = page.getByRole('navigation', { name: 'Finance', exact: true })
    await menu.getByRole('link', { name: 'Overview', exact: true }).waitFor()
    if (!baseline) {
      assert.equal(await menu.getByRole('link').count(), 9)
      assert.doesNotMatch(await menu.innerText(), /mock|prototype|sample|demo/i)
    }
    await menu.screenshot({ path: resolve(output, `menu-${width}.png`), animations: 'disabled' })
    await menu.getByRole('link', { name: 'Receipts', exact: true }).click()
    await page.locator('[data-finance-screen="receipts"]').waitFor()
    requests.length = 0
    for (const screen of screens) {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${screen}`, { timeout: 180_000 })
      await page.locator(`[data-finance-screen="${screen}"]`).waitFor()
      await page.getByRole('status').filter({ hasText: /Loading (mock screen|page)/ }).waitFor({ state: 'detached' })
      await page.getByRole('heading').first().waitFor()
      await page.evaluate(() => document.fonts.ready)
      if (!baseline) assert.doesNotMatch(await page.locator('body').innerText(), /mock|prototype|sample|fictional|wireframe/i)
      if (screen === 'upload') {
        await page.locator('input[type="file"]').setInputFiles({ name: 'receipt.pdf', mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF receipt') })
        if (!baseline) assert.doesNotMatch(await page.locator('body').innerText(), /mock|prototype|sample|fictional|wireframe/i)
      }
      await page.screenshot({ path: resolve(output, `${screen}-${width}.png`), fullPage: true, animations: 'disabled' })
      results.push({ screen, width })
    }
    assert.deepEqual(errors, [])
    // The ordinary shell entry fixture supplies its existing synthetic shell reads.
    assert.deepEqual(requests, [])
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), baseline, results,
  }, null, 2))
  console.log(`Verified ${results.length} Finance page presentations and both menu entry points`)
} finally {
  await browser.close()
  await server.close()
}
