import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

if (process.env.CI) throw new Error('Native document UI journeys are local-only, never CI.')
const base = new URL(process.env.FINANCE_NATIVE_DOCUMENTS_BASE_URL ?? 'http://127.0.0.1:5455')
if (!['localhost', '127.0.0.1'].includes(base.hostname)) throw new Error('A local fixture server is required.')
const output = process.env.FINANCE_NATIVE_DOCUMENTS_SHOTS_DIR
if (!output || !path.isAbsolute(output)) throw new Error('Set an absolute external screenshot directory.')
const root = fileURLToPath(new URL('../../../', import.meta.url))
const relative = path.relative(root, output)
if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
  throw new Error('Screenshots must stay outside the repository.')
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
let cases = 0
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: width === 390,
      hasTouch: width === 390 })
    const visit = async params => {
      const url = new URL('/e2e/finance-native-documents/index.html', base)
      url.search = new URLSearchParams(params).toString()
      const response = await page.goto(url.href)
      assert.ok(response?.ok(), 'Fixture entry must load')
      assert.ok((await response.text()).includes('@vite/client'), 'Use the source dev server, not a stale bundle')
    }
    const screenshot = async name => {
      await page.screenshot({ path: path.join(output, name + '-' + width + '.png'), fullPage: true })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      assert.equal(overflow, false, 'The changed page must fit the viewport')
    }
    await visit({})
    await page.getByRole('button', { name: 'Open I/0001', exact: true }).waitFor()
    await screenshot('invoice-inventory')
    await page.getByRole('button', { name: 'Open I/0001', exact: true }).click()
    await page.getByRole('heading', { name: 'Invoice I/0001', exact: true }).waitFor()
    await page.getByText('70.00 GBP', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Check original receipt' }).click()
    await page.getByText('The original operation has a committed receipt in this history.', { exact: true }).waitFor()
    await screenshot('invoice-detail'); cases++
    await visit({ mode: 'paged' })
    await page.getByRole('button', { name: 'Next page', exact: true }).click()
    await page.getByRole('button', { name: 'Open I/0002', exact: true }).waitFor()
    await screenshot('inventory-second-page')
    await page.getByRole('button', { name: 'Previous page', exact: true }).click()
    await page.getByRole('button', { name: 'Open I/0001', exact: true }).waitFor(); cases++
    await visit({ kind: 'credit', scene: 'detail' })
    await page.getByRole('heading', { name: 'Credit note C/0001', exact: true }).waitFor()
    await page.getByText('90.00 GBP', { exact: true }).waitFor()
    await screenshot('credit-detail')
    await page.getByRole('button', { name: 'Open original invoice' }).click()
    await page.getByRole('heading', { name: 'Invoice I/0001', exact: true }).waitFor(); cases++
    for (const mode of ['empty', 'denied', 'unavailable', 'balanceDenied', 'receiptNull', 'receiptDenied', 'wrongTeam']) {
      await visit({ mode, scene: mode === 'empty' ? 'inventory' : 'detail' })
      if (['receiptNull', 'receiptDenied'].includes(mode))
        await page.getByRole('button', { name: 'Check original receipt' }).click()
      await page.getByText('Loading recorded information…', { exact: true }).first()
        .waitFor({ state: 'hidden' })
      if (mode === 'receiptNull') await page.getByText(/The operation may still commit/).waitFor()
      if (mode === 'receiptDenied' || mode === 'balanceDenied')
        await page.getByText('You cannot read this information. Ask for the relevant Finance access in this team.').waitFor()
      if (mode === 'empty') await page.getByText('No invoices are recorded in this view.').waitFor()
      await screenshot(mode); cases++
    }
    await visit({ scene: 'detail', artifacts: 'refused' })
    await page.getByRole('button', { name: 'Download PDF' }).click()
    await page.getByText(/The document could not be opened/).waitFor()
    await page.getByText('70.00 GBP', { exact: true }).waitFor(); await screenshot('artifact-refused'); cases++
    for (const filter of ['debtor', 'reviewed']) {
      await visit({ mode: 'remapped', filter })
      if (filter === 'debtor') await page.getByRole('button', { name: 'Open I/0001', exact: true }).waitFor()
      else await page.getByText('No recorded documents match this exact client filter.').waitFor()
      await screenshot('filter-' + filter); cases++
    }
    for (const lang of ['cs', 'de', 'fr', 'it', 'es', 'en-US']) {
      await visit({ scene: 'detail', lang })
      await page.locator('[data-finance-native-document] [data-nessie-private]').waitFor()
      await screenshot('translated-detail-' + lang); cases++
    }
    await visit({ scene: 'detail' })
    await page.getByText('70.00 GBP', { exact: true }).waitFor()
    await page.evaluate(() => window.__financeNativeDocumentsFixture.retirePilot())
    await page.getByText('70.00 GBP', { exact: true }).waitFor({ state: 'hidden' }); cases++
    await page.close()
  }
  assert.ok(cases > 0)
  console.log('Native document local journeys passed:', cases)
} finally { await browser.close() }
