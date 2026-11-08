import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from './business-server.mjs'
import { runFiltersBulkFlows } from './filters-bulk-flows.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const baseline = process.env.FINANCE_FILTERS_BASE === '1'
await mkdir(output, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim()
const server = await startBusinessServer()
server.config.server.preTransformRequests = false
const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
assert.ok(health.ok && (await health.text()).includes('@vite/client'))
const browser = await launchBrowser()
const receipts = [], errors = [], consoleErrors = [], requests = []
let currentPage
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    currentPage = page
    page.setDefaultTimeout(20000)
    page.setDefaultNavigationTimeout(180000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('request', request => {
      if (request.url().includes('/api/') || ['fetch', 'xhr'].includes(request.resourceType())) requests.push(request.url())
    })
    const at = async id => {
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
    }
    const click = name => page.getByRole('button', { name, exact: true }).click()
    const capture = async name => {
      await page.evaluate(() => document.fonts.ready)
      const screenshot = `${name}-${width}.png`
      await page.screenshot({ path: resolve(output, screenshot), animations: 'disabled' })
      const text = await page.locator('body').innerText()
      await writeFile(resolve(output, `${name}-${width}.txt`), text)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name)
      receipts.push({ width, state: name, screenshot, text })
    }
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`)
    await page.getByRole('navigation', { name: 'Finance', exact: true })
      .getByRole('link', { name: 'Transactions', exact: true }).click()
    await at('transactions')
    await capture('transactions')
    await click('Filters')
    await at('transaction_filters')
    await capture('transaction-filters')
    await click('Apply filters')
    await at('transactions_filtered')
    await capture('transactions-filtered')
    if (baseline) for (const id of ['transactions_no_matches', 'transaction_bulk', 'transaction_bulk_confirm',
      'transaction_bulk_done', 'receipt_filters', 'receipt_filtered', 'receipt_bulk', 'bulk_category',
      'bulk_result', 'eurotrain_conflict', 'eurotrain_latest']) {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`)
      await at(id)
      await capture(id.replaceAll('_', '-'))
    }
    if (!baseline) await runFiltersBulkFlows({ page, width, at, click, capture })
    await context.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(consoleErrors, [])
  assert.deepEqual(requests, [])
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ revision, tree, baseline,
    diff: execFileSync('git', ['diff', '--stat'], { encoding: 'utf8' }).trim(),
    workingStatus: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }).trim(),
    host: 'Maxis', node: process.version, platform: process.platform,
    browser: 'headless Chrome', browserVersion: browser.version(), executablePath: process.env.CHROMIUM_PATH,
    height: 900, receipts, errors, consoleErrors, requests }, null, 2))
  console.log(`Verified ${receipts.length} ${baseline ? 'actual-base' : 'final'} states`)
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({ path: resolve(output, 'failure.png') })
    await writeFile(resolve(output, 'failure.txt'), `${error}\n${await currentPage.locator('body').ariaSnapshot()}`)
  }
  throw error
} finally {
  await browser.close()
  await server.close()
}
