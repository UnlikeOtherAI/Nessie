import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve, relative } from 'node:path'
import { createServer } from 'vite'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_PORT, ADMIN_URL, ADMIN_ROOT, REPO_ROOT } from '../../navigation/lib/config.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const baseRevision = 'c5fc2af6b179c8a5b9fb133a84190bf7686bae1f'
const base = process.env.FINANCE_HOME_RETAIL_BASE === '1'
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const revision = base ? baseRevision : git('rev-parse', 'HEAD')
const tree = git('rev-parse', `${revision}^{tree}`), dirty = git('status', '--porcelain')
const aliases = { '@nessie/client-core': 'packages/client-core/src/index.ts',
  '@nessie/schemas/custom-theme': 'packages/schemas/src/custom-theme.ts', '@nessie/schemas': 'packages/schemas/src/index.ts',
  '@nessie/screen-bar': 'packages/screen-bar/src/index.ts', '@nessie/executor-protocol': 'executor/packages/protocol/src/index.ts',
  '@unlikeotherai/billing-statement-protocol': 'packages/billing-statement-protocol/src/index.ts' }
const protocol = resolve(REPO_ROOT, 'executor/packages/protocol/src').replaceAll('\\', '/')
const server = await createServer({ root: ADMIN_ROOT, configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
  cacheDir: resolve(ADMIN_ROOT, `node_modules/.vite-finance-home-${base ? 'before' : 'after'}`),
  resolve: { alias: [...Object.entries(aliases).map(([find, path]) => ({ find: new RegExp(`^${find}$`),
    replacement: resolve(REPO_ROOT, path) })), { find: /^@nessie\/executor-protocol\/(.+)$/, replacement: `${protocol}/$1.ts` }] },
  optimizeDeps: { entries: ['e2e/finance-mock/entry.html'] },
  plugins: base ? [{ name: 'exact-home-base', enforce: 'pre', load(id) {
    const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
    if (path.startsWith('admin/src/components/features/finance/') && /\.tsx?$/.test(path)
      || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)
      || ['admin/src/pages/FinancePage.tsx', 'admin/src/navigation/finance-surfaces.ts'].includes(path)) {
      return execFileSync('git', ['show', `${baseRevision}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
    }
  } }] : [], server: { host: '127.0.0.1', port: ADMIN_PORT, strictPort: true },
})
let browser, active
const receipts = [], errors = [], requests = []
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=', 'base64')
await mkdir(output, { recursive: true })
try {
  await server.listen()
  const response = await fetch(`${ADMIN_URL}/e2e/finance-mock/entry.html`)
  assert.equal(response.status, 200); assert.match(await response.text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', acceptDownloads: true })
    const page = await context.newPage(); active = page; page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]`)
    const settled = async () => {
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
    }
    const wait = async id => { await screen(id).waitFor(); await settled() }
    const click = label => page.getByRole('button', { name: label, exact: true }).click()
    const field = (id, value) => page.locator(`#finance-${id}`).fill(value)
    const row = text => page.getByRole('row').filter({ hasText: text })
      .or(page.locator('[data-finance-node]').filter({ hasText: text })).first().click()
    const menu = async label => {
      const dialog = page.getByRole('dialog')
      if (await dialog.count()) {
        await dialog.last().getByRole('button', { name: 'Close', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
      }
      const nav = page.getByRole('navigation', { name: 'Finance', exact: true })
      if (width === 390 && !await nav.isVisible()) await click('Finance menu')
      await nav.waitFor()
      await nav.getByRole('link', { name: label, exact: true }).click()
    }
    const start = async (extra = '', path) => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html?${extra}${path ? `&path=${encodeURIComponent(path)}` : ''}`,
        { waitUntil: 'domcontentloaded', timeout: 180000 })
      if (!path) {
        const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true })
        await nav.getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true }).click()
        if (width === 390) await page.getByRole('navigation', { name: 'Finance', exact: true })
          .getByRole('link', { name: 'Overview', exact: true }).click()
        await wait('overview')
        if (width === 1280) await page.getByRole('navigation', { name: 'Finance', exact: true })
          .getByRole('link', { name: 'Overview', exact: true }).waitFor()
      }
    }
    const foregroundText = async () => {
      const dialog = page.getByRole('dialog').last()
      return (await dialog.isVisible() ? dialog : page.locator('main')).innerText()
    }
    const capture = async name => {
      await settled()
      await page.mouse.move(0, 0)
      await page.locator('.admin-page-body').evaluateAll(nodes => nodes.forEach(node => { node.scrollTop = 0 }))
      const path = resolve(output, `${name}-${width}.png`)
      await page.screenshot({ path, animations: 'disabled' })
      const text = await foregroundText()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
      assert.equal(overflow, false, name)
      const sha256 = createHash('sha256').update(await readFile(path)).digest('hex')
      receipts.push({ name, width, path, sha256, text, overflow })
      if (['overview', 'overview-personalized', 'retail-review', 'overview-after-completion'].includes(name)) {
        await page.locator('.admin-page-body').evaluateAll(nodes => nodes.forEach(node => { node.scrollTop = node.scrollHeight }))
        await page.screenshot({ path: resolve(output, `${name}-lower-${width}.png`), animations: 'disabled' })
      }
    }
    const observe = async name => receipts.push({ name, width, text: await foregroundText() })
    await start(); await capture('overview')
    await click('Change overview'); await wait('overview_customise')
    for (const label of ['Receipts needing review', 'Unreconciled accounts', 'Invoices due']) {
      await page.getByRole('checkbox', { name: label, exact: true }).uncheck()
    }
    for (const label of ['Income and spending', 'Spending by category', 'Account balances', 'Difference', 'Calendar and activity']) {
      await page.getByRole('checkbox', { name: label, exact: true }).check()
    }
    await capture('overview-customise'); await click('Save overview'); await wait('overview'); await capture('overview-personalized')
    if (!base) {
      await screen('overview').getByRole('heading', { name: 'Account balances', exact: true }).waitFor()
      assert.equal(await screen('overview').getByRole('button', { name: /^Needs review/ }).count(), 0)
    }
    await click('Change overview'); await wait('overview_customise'); await click('Restore default')
    if (!base) {
      await wait('overview_customise'); await capture('overview-default-draft')
      await click('Cancel'); await wait('overview')
      await screen('overview').getByRole('heading', { name: 'Account balances', exact: true }).waitFor()
      await click('Change overview'); await click('Restore default'); await click('Save overview')
    }
    await wait('overview'); await capture('overview-default-restored')
    await start(); await menu('Receipts'); await wait('receipts'); await row('OfficeLab'); await wait('receipt_review')
    await field('input_291', ''); await field('input_292', ''); await field('input_293', '126.00')
    await click('Switch team')
    if (base) { await page.getByRole('dialog').waitFor(); await click('Save and leave') }
    await wait('team_switch'); await capture('receipt-switch')
    await click(base ? 'Save and switch to Retail' : 'Save and continue to Retail'); await wait('team_other')
    await click('Return to Studio'); await wait('overview'); await menu('Receipts'); await row('OfficeLab')
    await wait('receipt_review'); await observe('receipt-switch-readback')
    if (!base) assert.equal(await page.locator('#finance-input_293').inputValue(), '126.00')
    if (!base) {
      await field('input_293', 'bad'); await click('Switch team'); await wait('team_switch')
      await click('Save and continue to Retail')
      await wait('receipt_review'); await page.getByText(/finite, non-negative amount/).first().waitFor()
      await observe('receipt-switch-invalid'); await field('input_293', '127.00'); await click('Switch team')
      await wait('team_switch'); await click('Keep editing'); await wait('receipt_review')
      assert.equal(await page.locator('#finance-input_293').inputValue(), '127.00')
      await click('Switch team'); await wait('team_switch'); await click('Discard and continue to Retail')
      await wait('team_other'); await click('Return to Studio'); await menu('Receipts'); await row('OfficeLab')
      await wait('receipt_review'); assert.equal(await page.locator('#finance-input_293').inputValue(), '126.00')
    }
    await start('saveFailure=once'); await menu('Receipts'); await row('OfficeLab'); await wait('receipt_review')
    await field('input_291', ''); await field('input_292', ''); await field('input_293', '135.00')
    await click('Save changes'); await wait('offline'); await capture('offline')
    await field('input_2407', 'bad'); await click('Retry saving')
    if (!base) { await wait('offline'); await capture('offline-invalid'); await field('input_2407', '136.00') }
    else { await wait('receipt_saved') }
    if (!base) { await click('Keep editing'); await wait('receipt_review')
      assert.equal(await page.locator('#finance-input_293').inputValue(), '136.00')
      await click('Save changes'); await wait('receipt_saved'); await observe('offline-kept-readback') }
    await start(); await menu('Invoices'); await click('New invoice'); await wait('invoice_new')
    await field('input_937', '425.00'); await click('Switch team'); await wait('team_switch'); await capture('invoice-switch')
    await click(base ? 'Save and switch to Retail' : 'Save and continue to Retail')
    if (base) await wait('invoice_draft')
    else {
      await wait('team_other'); await click('Return to Studio'); await menu('Invoices'); await wait('invoices')
      await page.getByLabel('Search invoices', { exact: true }).fill('INV-015'); await row('INV-015'); await wait('invoice_draft')
      await screen('invoice_draft').getByText('£570.00', { exact: true }).first().waitFor()
    }
    await observe('invoice-switch-readback')
    await start('saveFailure=once'); await menu('Invoices'); await click('New invoice'); await wait('invoice_new')
    await field('input_937', 'bad'); await click('Save draft'); await wait('offline'); await capture('invoice-offline')
    if (!base) {
      await click('Retry saving'); await wait('offline'); await page.getByRole('alert').waitFor(); await capture('invoice-offline-invalid')
      await field('input_937', '430.00'); await click('Retry saving'); await wait('invoice_draft')
      await screen('invoice_draft').getByText('£576.00', { exact: true }).first().waitFor()
      await observe('invoice-offline-readback')
    }
    await start(); await menu('Invoices'); await click('New invoice'); await wait('invoice_new')
    await click('Add invoice line'); await wait('invoice_lines'); await click('Remove Printed handbook')
    await wait('invoice_design_only'); await click('Edit retained Design services'); await wait('invoice_design_edit')
    await field('input_3461', '450.00'); await field('input_3462', '90.00'); await click('Save retained line')
    await wait('invoice_design_draft'); await menu('Invoices'); await click('Open customers in Clients'); await wait('clients')
    await row('Oak & Co'); await wait('clients_customer'); await observe('clients-design-draft')
    await row('INV-015'); await wait('invoice_design_draft'); await observe('clients-draft-reopen')
    await start(); await menu('Invoices'); await row('INV-014'); await wait('invoice')
    await click('Credit or cancel'); await wait('invoice_cancel'); await click('Prepare credit note'); await wait('invoice_credit')
    await field('input_1023', '1200.00'); await field('input_1024', 'Project cancelled')
    await click('Review credit note'); await wait('invoice_credit_review'); await click('Confirm credit note'); await wait('invoice')
    await menu('Invoices'); await click('Open customers in Clients'); await wait('clients'); await row('Oak & Co')
    await wait('clients_customer'); await observe('clients-credited')
    await start(); await menu('Receipts'); await row('OfficeLab'); await wait('receipt_review'); await click('Mark ready')
    await wait('receipt_ready_linked'); await menu('Overview'); await wait('overview'); await capture('overview-after-ready')
    if (!base) assert.equal(await screen('overview').getByRole('row').filter({ hasText: 'OfficeLab · OL-1082' }).count(), 0)
    await screen('overview').getByRole('button', { name: /^To reconcile/ }).click(); await wait('reconcile')
    await click('Start matching'); await wait('reconcile_match'); await click('Match remaining refund'); await wait('reconcile_ready')
    await click('Finish reconciliation'); await wait('statement'); await menu('Overview'); await capture('overview-after-completion')
    await menu('Invoices'); await row('INV-013'); await wait('invoice_overdue'); await click('Record payment')
    await wait('payment_new_013'); await click('Inspect existing incoming transactions'); await wait('payment_pick_013')
    await row('INV-013'); await wait('payment_link_013'); await click('Link existing payment'); await wait('invoice_013_paid')
    await menu('Invoices'); await row('INV-014'); await wait('invoice'); await click('Record payment'); await wait('payment_new')
    await click('Link an existing transaction'); await wait('payment_pick'); await row('INV-014 balance')
    await wait('payment_link_confirm'); await click('Link payment'); await wait('invoice')
    await menu('Overview'); await wait('overview'); await capture('overview-after-payments')
    if (!base) assert.equal(await screen('overview').getByRole('button', { name: /^Due from customers/ }).innerText(),
      'Due from customers\n£0.00')
    await click(base ? 'Review missing rate' : 'Review missing rates'); await wait('exchange_rates')
    await click('Add or correct a dated rate'); await wait('exchange_rate_edit'); await field('input_1468', '0.90')
    await click('Save rate'); await wait('exchange_rates'); await menu('Overview'); await wait('overview')
    await capture('overview-rate-corrected')
    if (!base) assert.equal(await screen('overview').getByText(/Euro cloud services.*excluded/).count(), 0)
    await click('Switch team'); await wait('team_switch')
    await click(base ? 'Discard edits and switch to Retail' : 'Continue to Retail'); await wait('team_other')
    await click('Start Retail setup'); await wait('retail_empty'); await click('Set up Retail Finance'); await wait('retail_setup')
    await page.locator('#finance-select_1921').selectOption('EUR'); await capture('retail-setup')
    await click('Save Retail preferences'); await wait('retail_configured'); await capture('retail-configured')
    await click(base ? 'Add Retail account' : 'Add account'); await wait('retail_account_new')
    await field('input_3614', 'Shop float'); await field('input_3616', '-12.34')
    if (!base) await page.locator('#finance-select_3615').selectOption('GBP')
    await capture('retail-account-editor')
    if (!base) {
      await field('input_3614', ''); await click('Create Retail account'); await wait('retail_account_new')
      await page.getByRole('alert').waitFor(); await capture('retail-account-invalid'); await field('input_3614', 'Shop float')
    }
    await click('Create Retail account'); await wait('retail_account'); await capture('retail-account')
    await menu('Accounts'); await wait('retail_accounts'); await capture('retail-accounts');
    await (base ? click('Open Retail account') : row('Shop float')); await wait('retail_account')
    if (!base) await screen('retail_account').getByText('Shop float · GBP · -£12.34', { exact: true }).waitFor()
    await menu('Preferences'); await wait('retail_preferences'); await capture('retail-preferences')
    if (!base) {
      await click('Change reporting currency'); await wait('retail_setup'); await page.locator('#finance-select_1921').selectOption('CZK')
      await click('Cancel'); await wait('retail_preferences'); await screen('retail_preferences').getByText(/EUR/).waitFor()
      await click('Change reporting currency'); await wait('retail_setup'); await page.locator('#finance-select_1921').selectOption('CZK')
      await click('Save Retail preferences'); await wait('retail_configured')
      await screen('retail_configured').getByText(/CZK/).waitFor()
      await menu('Accounts'); await row('Shop float'); await wait('retail_account')
      await screen('retail_account').getByText('Shop float · GBP · -£12.34', { exact: true }).waitFor()
    }
    await menu('Receipts'); await wait('retail_receipts'); await click(base ? 'Add Retail receipt' : 'Add receipt')
    await wait('retail_capture'); await capture('retail-capture')
    if (!base) {
      await click('Review receipt'); await wait('retail_capture'); await page.getByRole('alert').waitFor()
      await capture('retail-capture-invalid')
    }
    await page.locator('input[type="file"]').setInputFiles({ name: 'shop-selected.png', mimeType: 'image/png', buffer: png })
    await page.getByText('shop-selected.png', { exact: true }).waitFor()
    await click(base ? 'Upload receipt' : 'Review receipt'); await wait('retail_receipt_review')
    if (!base) {
      await click('Mark receipt ready'); await wait('retail_receipt_review'); await capture('retail-review-invalid')
      assert.equal(await page.locator('#finance-retail-currency').inputValue(), 'CZK')
      await field('retail-supplier', 'Parking shop'); await field('retail-total', '5.00')
      await page.locator('#finance-retail-currency').selectOption('GBP')
    }
    await capture('retail-review')
    if (!base) {
      await click('View original'); await page.getByRole('dialog').waitFor(); await capture('retail-original')
      await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' })
      const download = page.waitForEvent('download'); await click('Download original'); const saved = await download
      assert.equal(saved.suggestedFilename(), 'shop-selected.png')
      const path = await saved.path(); assert.deepEqual(await readFile(path), png)
      receipts.push({ name: 'retail-download', width, filename: saved.suggestedFilename(), bytes: png.length,
        sha256: createHash('sha256').update(png).digest('hex') })
    }
    await click(base ? 'Mark Retail receipt ready' : 'Mark receipt ready'); await wait('retail_receipt_ready')
    await capture('retail-ready'); await menu('Receipts'); await wait('retail_receipts'); await capture('retail-receipts')
    await (base ? click('Inspect reviewed Retail receipt') : row('shop-selected.png')); await wait('retail_receipt_ready')
    if (!base) {
      await page.getByRole('button', { name: /^Back from/ }).click(); await wait('retail_receipts')
      await row('shop-selected.png'); await wait('retail_receipt_ready'); await click('View original')
      await page.getByRole('dialog').waitFor()
      await page.evaluate(() => window.__financeFixtureRetireTeam('retail-record-retirement'))
      await page.getByRole('dialog').waitFor({ state: 'hidden' }); await wait('retail_receipts')
      assert.equal(await screen('retail_receipts').getByText('shop-selected.png', { exact: true }).count(), 0)
      receipts.push({ name: 'retail-retirement', width, result: 'receipt, account, currency and viewer retired' })
    }
    await start('', '/finance/readonly_finance'); await wait('readonly_finance'); await click('Open shared receipt')
    await wait('permission_readonly'); await click('View original'); await wait('readonly_source'); await click('Next page')
    await wait('readonly_source_2'); await observe('readonly-missing-page')
    assert.equal(await screen('readonly_source_2').getByRole('button', { name: 'Download original', exact: true }).count(), 0)
    await click('Return to details'); await wait('permission_readonly')
    if (!base) {
      await start(); await click('Change overview'); await page.getByRole('checkbox', { name: 'Account balances' }).check()
      await click('Save overview'); await wait('overview')
      await page.evaluate(() => window.__financeFixtureRetireTeam('home-retail-retirement'))
      await click('Change overview'); await wait('overview_customise')
      assert.equal(await page.getByRole('checkbox', { name: 'Account balances' }).isChecked(), false)
      receipts.push({ name: 'selected-team-retirement', width, result: 'home choices reset to defaults' })
    }
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    await context.close()
  }
} catch (error) {
  if (active && !active.isClosed()) await active.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await writeFile(resolve(output, 'receipt.json'), JSON.stringify({ base, baseRevision, productRevision: revision, tree, dirty,
    host: process.env.COMPUTERNAME, node: process.version, receipts, errors, requests }, null, 2))
  await browser?.close(); await server.close()
}
console.log(`Home/Retail journey passed: ${receipts.length} receipts`)
