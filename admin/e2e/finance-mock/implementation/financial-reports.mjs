import { reportCashEffects } from './financial-report-effects.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, relative } from 'node:path'
import { createServer } from 'vite'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_PORT, ADMIN_URL, ADMIN_ROOT, REPO_ROOT } from '../../navigation/lib/config.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const baseRevision = 'f1aaa86f7885b083d7985d2f318b73110f2dbf4f'
const base = process.env.FINANCE_REPORTS_BASE === '1'
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const tree = execFileSync('git', ['rev-parse', base ? `${baseRevision}^{tree}` : 'HEAD^{tree}'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const aliases = { '@nessie/client-core': 'packages/client-core/src/index.ts',
  '@nessie/schemas/custom-theme': 'packages/schemas/src/custom-theme.ts', '@nessie/schemas': 'packages/schemas/src/index.ts',
  '@nessie/screen-bar': 'packages/screen-bar/src/index.ts', '@nessie/executor-protocol': 'executor/packages/protocol/src/index.ts',
  '@unlikeotherai/billing-statement-protocol': 'packages/billing-statement-protocol/src/index.ts' }
const protocol = resolve(REPO_ROOT, 'executor/packages/protocol/src').replaceAll('\\', '/')
const server = await createServer({ root: ADMIN_ROOT, configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
  cacheDir: resolve(ADMIN_ROOT, `node_modules/.vite-finance-reports-${base ? 'before' : 'after'}`),
  resolve: { alias: [...Object.entries(aliases).map(([find, path]) => ({ find: new RegExp(`^${find}$`),
    replacement: resolve(REPO_ROOT, path) })), { find: /^@nessie\/executor-protocol\/(.+)$/, replacement: `${protocol}/$1.ts` }] },
  optimizeDeps: { entries: ['e2e/finance-mock/index.html'] },
  plugins: base ? [{ name: 'exact-report-base', enforce: 'pre', load(id) {
    const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
    if (path.startsWith('admin/src/components/features/finance/') && /\.tsx?$/.test(path)
      || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)
      || ['admin/src/pages/FinancePage.tsx', 'admin/src/navigation/finance-surfaces.ts'].includes(path)) {
      return execFileSync('git', ['show', `${baseRevision}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
    }
  } }] : [], server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
})
let browser, active
const receipts = []
await mkdir(output, { recursive: true })
try {
  await server.listen()
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.equal(health.status, 200); assert.match(await health.text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage(), errors = [], requests = []
    active = page; page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]`)
    const wait = async id => { await screen(id).waitFor(); await page.evaluate(() => document.fonts.ready) }
    const start = async (id, menu = false) => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}${menu ? '&entry=menu' : ''}`,
        { waitUntil: 'domcontentloaded', timeout: 120000 })
      if (!menu || width === 1280) await wait(id)
      else await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
    }
    const click = async label => page.getByRole('button', { name: label, exact: true }).click()
    const menu = async label => {
      if (width === 390 && !await page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) {
        await click('Finance menu')
      }
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: label, exact: true }).click()
    }
    const row = async text => page.getByRole('row').filter({ hasText: text })
      .or(page.getByRole('button', { name: new RegExp(text) })).first().click()
    const capture = async name => {
      await page.mouse.move(0, 0)
      await page.locator('.admin-page-body').evaluateAll(nodes => nodes.forEach(node => { node.scrollTop = 0 }))
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: false, animations: 'disabled' })
      if (['analysis-editor', 'analysis-preview', 'activity', 'categories', 'november-income'].includes(name)) {
        await page.locator('.admin-page-body').evaluateAll(nodes => nodes.forEach(node => { node.scrollTop = node.scrollHeight }))
        await page.screenshot({ path: resolve(output, `${name}-lower-${width}.png`), animations: 'disabled' })
      }
      const state = await page.locator('[data-finance-screen]').getAttribute('data-finance-screen')
      receipts.push({ name, width, state, text: await screen(state).innerText(), errors: [...errors],
        apiRequests: [...requests] })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    }
    await start('overview', true); await menu('Reports'); await wait('reports')
    await page.getByLabel('From', { exact: true }).fill('2026-10-01')
    await page.getByLabel('To', { exact: true }).fill('2026-10-31')
    await row('Income and spending'); await wait('report_income')
    if (!base) { await screen('report_income').getByText('£300.00', { exact: true }).waitFor() }
    await capture('october-income')
    await menu('Reports'); await wait('reports')
    await page.getByLabel('From', { exact: true }).fill('2026-11-01')
    await page.getByLabel('To', { exact: true }).fill('2026-11-04')
    await row('Income and spending'); await wait('report_income'); await capture('november-income')
    if (!base) await screen('report_income').getByText('£950.00', { exact: true }).waitFor()
    await click('Inspect source transactions'); await wait('transactions'); await capture('income-sources')
    await menu('Reports'); await row('Categories and suppliers'); await wait('report_categories'); await capture('categories')
    await row('Office supplies'); await wait('account'); await capture('category-sources')
    if (!base) {
      assert.equal(await screen('account').getByText('Studio rent', { exact: true }).count(), 0)
      await click('Return to report'); await wait('report_categories')
    }
    await menu('Reports'); await row('Custom analysis'); await wait('analysis'); await click('New analysis'); await wait('analysis_new')
    await page.getByLabel('Name', { exact: true }).fill('Studio spending')
    await page.getByLabel('From', { exact: true }).fill('2026-11-01')
    await page.getByLabel('To', { exact: true }).fill('2026-11-03')
    await page.getByLabel('Measure', { exact: true }).selectOption('Expense amount')
    await page.getByLabel('Group by', { exact: true }).selectOption('Supplier')
    await page.getByLabel('Series', { exact: true }).selectOption('None')
    await page.getByLabel('Accounts', { exact: true }).selectOption('All accounts')
    await page.getByLabel('Category', { exact: true }).selectOption('All categories')
    await page.getByLabel('Tag filter', { exact: true }).fill('Studio')
    await page.getByLabel('Chart type', { exact: true }).selectOption('Line')
    await page.getByLabel('Currencies', { exact: true }).selectOption('Original currencies separately')
    await capture('analysis-editor')
    await click('Preview chart'); await wait('analysis_chart'); await capture('analysis-preview')
    await click(base ? 'Inspect October sources' : 'Inspect source transactions'); await wait('analysis_sources')
    await capture('analysis-sources'); await click('Back to analysis'); await wait('analysis_chart')
    await click('Save analysis'); await wait('analysis'); await capture('analysis-saved')
    if (!base) {
      await row('Studio spending'); await wait('analysis_chart'); await click('Edit analysis'); await wait('analysis_new')
      await page.getByLabel('Name', { exact: true }).fill('Discard me')
      await click('Cancel'); await wait('analysis'); assert.equal(await screen('analysis').getByText('Discard me').count(), 0)
      await row('Studio spending'); await click('Edit analysis'); await wait('analysis_new')
      await page.getByLabel('From', { exact: true }).fill('2027-12-31'); await click('Preview chart')
      await page.getByRole('alert').filter({ hasText: 'valid dates' }).waitFor(); await capture('analysis-invalid')
      await click('Cancel'); await wait('analysis')
    }
    await menu('Reports'); await row('Custom analysis'); await wait('analysis'); await click('New analysis')
    await wait('analysis_new'); await page.getByLabel('Name', { exact: true }).fill('Spending composition')
    await page.getByLabel('From', { exact: true }).fill('2026-11-01')
    await page.getByLabel('To', { exact: true }).fill('2026-11-03')
    await page.getByLabel('Measure', { exact: true }).selectOption('Expense amount')
    await page.getByLabel('Group by', { exact: true }).selectOption('Supplier')
    await page.getByLabel('Series', { exact: true }).selectOption('Tag')
    await page.getByLabel('Accounts', { exact: true }).selectOption('All accounts')
    await page.getByLabel('Category', { exact: true }).selectOption('All categories')
    await page.getByLabel('Tag filter', { exact: true }).fill('')
    await page.getByLabel('Chart type', { exact: true }).selectOption('Pie')
    await page.getByLabel('Currencies', { exact: true }).selectOption('Convert using dated rates')
    await click('Preview chart'); await wait('analysis_chart'); await capture('analysis-pie')
    if (!base) { await page.getByText(/Pie charts show positive values only/).waitFor(); await click('Cancel') }
    await menu('Transactions'); await click('New transaction'); await wait('transaction_new')
    await page.getByLabel('Payee or payer', { exact: true }).fill('Report paper')
    await page.getByLabel('Amount · GBP', { exact: true }).fill('30.00')
    await page.getByLabel('Date', { exact: true }).fill('2026-11-02')
    await page.getByLabel('Tags', { exact: true }).fill('Studio')
    await click('Save transaction'); await wait('transaction')
    await menu('Reports'); await row('Income and spending'); await wait('report_income'); await capture('created-cash-report')
    if (!base) await screen('report_income').getByText('£1,178.00', { exact: true }).waitFor()
    await menu('Transactions'); await page.getByLabel('Search transactions', { exact: true }).fill('Report paper')
    await row('Report paper'); await wait('transaction'); await click('Split categories'); await wait('office_split')
    await page.getByLabel('Amount · GBP', { exact: true }).nth(0).fill('20.00')
    await page.getByLabel('Amount · GBP', { exact: true }).nth(1).fill('10.00')
    await page.getByLabel('Category', { exact: true }).nth(0).selectOption('Travel')
    await page.getByLabel('Category', { exact: true }).nth(1).selectOption('Office supplies')
    await click('Save split'); await wait('transaction')
    await menu('Reports'); await row('Categories and suppliers'); await wait('report_categories'); await capture('split-category-report')
    await row('Office supplies'); await wait('account'); await capture('split-category-sources')
    if (!base) { await screen('account').getByText('£10.00', { exact: true }).or(screen('account').getByText('-£10.00', { exact: true })).waitFor() }
    await menu('Transactions'); await page.getByLabel('Search transactions', { exact: true }).fill('Report paper')
    await row('Report paper'); await click('Edit transaction'); await wait('transaction_edit')
    await click('Remove transaction'); await wait('transaction_delete'); await click('Keep transaction')
    await wait(base ? 'transaction' : 'transaction_edit')
    if (base) await click('Edit transaction')
    await click('Remove transaction'); await wait('transaction_delete')
    await click('Remove transaction'); await wait('transactions')
    await page.getByLabel('Search transactions', { exact: true }).fill('')
    await menu('Reports'); await row('Income and spending'); await wait('report_income'); await capture('deleted-cash-report')
    if (!base) await screen('report_income').getByText('£1,148.00', { exact: true }).waitFor()
    await menu('Reports'); await row('Account balances'); await wait('report_balances'); await capture('balances')
    await menu('Reports'); await click('View activity heatmap'); await wait('report_activity'); await capture('activity')
    await menu('Reports'); await page.getByLabel('From', { exact: true }).fill('2026-11-01')
    await page.getByLabel('To', { exact: true }).fill('2026-11-03')
    await row('Income and spending'); await click(base ? 'Resolve missing rate' : 'Review rates'); await wait('exchange_rates')
    await click('Add or correct a dated rate'); await wait('exchange_rate_edit')
    await page.getByLabel('Rate: 1 EUR in GBP', { exact: true }).fill('0.90')
    await click('Save rate'); await wait('report_income'); await capture('rate-corrected-income')
    await menu('Transactions'); await wait('transactions');
    await page.getByLabel('Search transactions', { exact: true }).fill('Euro cloud services'); await row('Euro cloud services'); await wait('eur_cloud_transaction')
    await capture('rate-corrected-source')
    await reportCashEffects({ page, menu, row, click, wait, capture, base })
    if (base) {
      await menu('Reports'); await page.getByLabel('Reporting currency', { exact: true }).selectOption('EUR')
      await row('Income and spending'); await wait('report_income'); await capture('eur-report')
      await menu('Preferences'); await row('Reporting'); await wait('reporting_preferences')
      await page.getByLabel('Reporting currency', { exact: true }).selectOption('CZK')
      await page.getByLabel('Reporting timezone', { exact: true }).selectOption('Europe/Prague')
      await page.getByLabel('Financial year begins', { exact: true }).selectOption('April')
      await click('Save preferences'); await wait('preferences'); await menu('Reports'); await row('Income and spending')
      await wait('report_income'); await capture('saved-preferences-report')
    }
    if (!base) {
      await menu('Transactions'); await page.getByLabel('Search transactions', { exact: true }).fill('Euro cloud services')
      await row('Euro cloud services'); await wait('eur_cloud_transaction')
      await screen('eur_cloud_transaction').getByText(/1 EUR = 0.90 GBP/).waitFor()
      await menu('Reports'); await page.getByLabel('Reporting currency', { exact: true }).selectOption('EUR')
      await row('Income and spending'); await wait('report_income'); await capture('eur-report')
      await screen('report_income').getByText('€29.00', { exact: true }).first().waitFor()
      await menu('Preferences'); await row('Reporting'); await wait('reporting_preferences')
      await page.getByLabel('Reporting currency', { exact: true }).selectOption('CZK')
      await page.getByLabel('Reporting timezone', { exact: true }).selectOption('Europe/Prague')
      await page.getByLabel('Financial year begins', { exact: true }).selectOption('April')
      await click('Save preferences'); await wait('preferences'); await menu('Reports'); await wait('reports')
      assert.equal(await page.getByLabel('Reporting currency', { exact: true }).inputValue(), 'CZK')
      await row('Income and spending'); await wait('report_income'); await capture('saved-preferences-report')
      await screen('report_income').getByText('Europe/Prague', { exact: false }).first().waitFor()
      await page.evaluate(() => window.__financeFixtureRetireTeam('report-retirement'))
      await menu('Reports'); await row('Custom analysis'); await wait('analysis')
      assert.equal(await screen('analysis').getByText('Studio spending', { exact: true }).count(), 0)
      receipts.push({ name: 'team-retirement', width, result: 'saved analysis and dated rates retired' })
    }
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    await context.close()
  }
} catch (error) {
  if (active && !active.isClosed()) await active.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await writeFile(resolve(output, 'receipt.json'), JSON.stringify({ base, baseRevision,
    productRevision: base ? baseRevision : revision, tree, dirty, host: process.env.COMPUTERNAME,
    node: process.version, receipts }, null, 2))
  await browser?.close(); await server.close()
}
console.log(`Report journey passed: ${receipts.length} receipts`)
