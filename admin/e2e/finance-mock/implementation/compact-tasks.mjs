import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { startCompactTaskServer, COMPACT_TASK_BASE } from './compact-tasks-server.mjs'
import { assertAdvertisedCoverage } from '../../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const base = process.env.FINANCE_COMPACT_BASE === '1'
await mkdir(output, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim()
const exercisedTree = base ? execFileSync('git', ['rev-parse', `${COMPACT_TASK_BASE}^{tree}`],
  { encoding: 'utf8' }).trim() : tree
const status = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()
const server = await startCompactTaskServer(base)
const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
assert.ok(health.ok && (await health.text()).includes('@vite/client'))
const browser = await launchBrowser()
const receipts = []
let currentPage
let passed = false
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    currentPage = page
    page.setDefaultTimeout(20000)
    page.setDefaultNavigationTimeout(120000)
    const errors = [], requests = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]`).last()
    const button = name => page.getByRole('button', { name, exact: true })
    const field = name => (base ? page : page.locator('[data-finance-task]').last())
      .getByLabel(name, { exact: true })
    const wait = async id => {
      await page.waitForFunction(id => document.querySelector('main[data-pathname]')?.getAttribute('data-pathname')
        === `/finance/${id}`, id)
      await screen(id).waitFor()
      await screen(id).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await page.evaluate(() => document.fonts.ready)
    }
    const start = async (id, assistant = false) => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}${assistant ? '&assistant=1' : ''}`,
        { waitUntil: 'domcontentloaded' })
      await wait(id)
    }
    const click = async (name, id) => { await button(name).click(); await wait(id) }
    const capture = async name => {
      await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
      await page.evaluate(async () => Promise.all(document.getAnimations()
        .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
        .map(animation => animation.finished.catch(() => undefined))))
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      receipts.push({ name, width, path: await page.locator('main[data-pathname]').getAttribute('data-pathname'),
        dialogs: await page.getByRole('dialog').count(), body: await page.locator('body').innerText() })
    }
    const records = () => page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      let value
      updateFinanceMock(session => { value = structuredClone(session.records); return session })
      return value
    })
    const assertTask = async (id, home) => {
      if (base) return
      assert.equal(await page.getByRole('dialog').count(), 1, id)
      assert.equal(await page.locator(`[data-finance-background="${home}"]`).count(), 1, id)
      assert.ok(await page.locator(`[data-finance-background="${home}"]`).getAttribute('inert') !== null)
    }
    // Ordinary shell menu -> New supplier, invalid Save, cancellation, retained Save/edit.
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor({ timeout: 120000 })
    await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link',
      { name: 'Suppliers', exact: true }).click()
    await wait('suppliers')
    await click('New supplier', 'supplier_new')
    await assertTask('supplier_new', 'suppliers')
    await capture('supplier-new')
    await field('Supplier name').fill('')
    await button('Save supplier').click()
    await page.getByRole('alert').waitFor()
    await capture('supplier-invalid')
    await click('Cancel', 'suppliers')
    if (!base) assert.equal(await button('New supplier').evaluate(node => document.activeElement === node), true)
    await click('New supplier', 'supplier_new')
    await field('Supplier name').fill('Compact vendor')
    await field('Billing email').fill('vendor@example.com')
    await click('Save supplier', 'supplier')
    assert.equal(Object.values((await records()).business.suppliers).filter(row => row.name === 'Compact vendor').length, 1)
    await click('Edit supplier', 'supplier_new')
    await field('Supplier name').fill('Do not save')
    await capture('supplier-edit')
    if (base) await click('Cancel', 'suppliers')
    else {
      await page.keyboard.press('Escape'); await wait('supplier')
      assert.equal((await records()).business.suppliers[(await records()).business.selectedSupplierId].name, 'Compact vendor')
      await click('Edit supplier', 'supplier_new')
      await page.evaluate(() => window.__fixtureHistoryBack()); await wait('supplier')
    }

    await start('account')
    await click('Edit account', 'account_edit')
    await assertTask('account_edit', 'account')
    await capture('account-edit')
    await field('Name').fill('')
    await button('Save account').click(); await page.getByRole('alert').waitFor()
    await capture('account-invalid')
    if (base) { await screen('account_edit').locator('button[aria-label]').first().click(); await wait('account') }
    else await click('Cancel', 'account')
    await click('Edit account', 'account_edit')
    await field('Name').fill('Reviewed Main')
    await click('Save account', 'account')
    assert.equal((await records()).ledger.accounts.main.name, 'Reviewed Main')
    await click('Edit account', 'account_edit')
    await click('Adjust recorded balance', 'balance_adjust')
    await assertTask('balance_adjust', 'account')
    await capture('balance-adjust')
    await click('Cancel', 'account')

    await start('receipt_lines')
    await click('Add line', 'receipt_line_new')
    await assertTask('receipt_line_new', 'receipt_lines')
    await capture('receipt-line-new')
    await field('Description').fill('Temporary line')
    await click('Cancel', 'receipt_lines')
    assert.equal((await records()).receipts.byId.office.lines.length, 1)
    await click('Add line', 'receipt_line_new')
    await field('Description').fill('Reviewed line')
    await field('Quantity').fill('1')
    await field('Unit price').fill('5.00')
    await click('Save line', 'receipt_lines')
    assert.equal((await records()).receipts.byId.office.lines.length, 2)

    await start('invoice_overdue')
    await click('Record payment', 'payment_new_013')
    await assertTask('payment_new_013', 'invoice_overdue')
    await capture('payment-new')
    await field('Amount received · GBP').fill('125.00')
    await click('Review new £300.00 entry', 'payment_review_013')
    await capture('payment-review')
    if (!base) {
      await assertTask('payment_review_013', 'invoice_overdue')
      await click('Cancel', 'invoice_overdue')
      await click('Record payment', 'payment_new_013')
      await field('Amount received · GBP').fill('125.00')
      await click('Review new £300.00 entry', 'payment_review_013')
      await click('Back to payment details', 'payment_new_013')
      assert.equal(await field('Amount received · GBP').inputValue(), '125.00')
      await page.keyboard.press('Escape'); await wait('invoice_overdue')
      assert.equal((await records()).business.invoices.inv013.status, 'issued')
      await click('Record payment', 'payment_new_013')
      await field('Amount received · GBP').fill('125.00')
      await click('Review new £300.00 entry', 'payment_review_013')
      await page.locator('[data-finance-node="button_2929"]').click()
      await page.locator('[data-finance-task]').waitFor({ state: 'detached' })
      assert.equal(Object.values((await records()).business.allocations)
        .filter(row => row.recordId === 'inv013' && row.amount === 12500 && row.id.startsWith('new-')).length, 1)
    }

    await start('duplicate_compare')
    await click('Continue', 'duplicate_confirm')
    await assertTask('duplicate_confirm', 'duplicate_compare')
    await capture('duplicate-confirm')
    await click('Change selection', 'duplicate_compare')

    await start('categories')
    await click('New category', 'category_new')
    await assertTask('category_new', 'categories')
    await capture('category-new')
    await page.setViewportSize({ width, height: 480 })
    await field('Name').fill('Compact category')
    await capture('category-keyboard-height')
    assert.ok(await button('Save category').isVisible())
    await click('Save category', 'categories')
    assert.equal((await records()).categories.filter(row => row.name === 'Compact category').length, 1)
    await page.setViewportSize({ width, height: 900 })
    await start('category_archive')
    await capture('category-archive')
    await start('exchange_rate_edit')
    await assertTask('exchange_rate_edit', 'exchange_rates')
    await capture('rate-deep-link')
    await field('Rate: 1 EUR in GBP').fill('0')
    await button('Save rate').click(); await page.getByRole('alert').waitFor()
    await capture('rate-invalid')
    await click('Cancel', 'exchange_rates')
    assert.equal((await records()).rates.length, 0)
    await start('supplier_new')
    await field('Supplier name').fill('Retired draft')
    await page.evaluate(() => window.__financeFixtureRetireTeam())
    await wait('supplier_new')
    assert.notEqual(await field('Supplier name').inputValue(), 'Retired draft')
    await capture('team-retired')

    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=suppliers&retained=${width === 390 ? '1' : 'split'}`,
      { waitUntil: 'domcontentloaded' })
    await wait('suppliers')
    await click('New supplier', 'supplier_new')
    await capture('supplier-retained-stack')
    await click('Cancel', 'suppliers')
    if (!base) {
      await page.waitForFunction(() => [...document.querySelectorAll('[data-page-header-action="button_7124"]')]
        .some(node => node === document.activeElement || node.contains(document.activeElement)))
      assert.equal(await page.getByRole('dialog').count(), 0)
      await click('New supplier', 'supplier_new')
      await page.evaluate(() => window.__fixtureHistoryBack()); await wait('suppliers')
      assert.equal(await page.getByRole('dialog').count(), 0)
    }

    // Shared Help and actual WebMCP inventory from the ordinary assistant fixture.
    await start('supplier_new', true)
    await button('Assistant').click()
    await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
    await capture('supplier-shared-help')
    if (!base) {
      await page.evaluate(() => window.__fixtureHistoryBack())
      await wait('supplier_new')
      assert.equal(await page.locator('[data-finance-task]').count(), 1)
      const inventory = await page.evaluate(async () => {
        const registered = window.__financeNativeTools
        const tool = registered.get('nessie_site_agent.page_inspect')
        if (!tool) throw new Error('Shared page_inspect WebMCP tool is not registered')
        return await tool.execute({ limit: 100 }, { signal: new AbortController().signal })
      })
      assert.equal(inventory.status, 'observed')
      const census = await page.evaluate(() => window.__financeControlInventory())
      const coverage = await assertAdvertisedCoverage(page, inventory, `supplier dialog ${width}`, census)
      const supplier = inventory.value.controls.find(control => control.name === 'Supplier name')
      assert.ok(supplier)
      const filled = await page.evaluate(async ref => window.__financeNativeTools.get('nessie_site_agent.page_fill')
        .execute({ fields: [{ ref, value: 'WebMCP compact supplier' }] }, { signal: new AbortController().signal }), supplier.ref)
      assert.equal(filled.status, 'dispatched')
      assert.equal(await field('Supplier name').inputValue(), 'WebMCP compact supplier')
      receipts.push({ name: 'webmcp-dialog-controls', width, inventory, coverage })
    }
    assert.deepEqual(errors, [], 'runtime errors')
    assert.deepEqual(requests, [], 'Finance API requests')
    receipts.push({ name: 'runtime-and-network', width, errors, requests })
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ base: COMPACT_TASK_BASE,
    exercisedRevision: base ? COMPACT_TASK_BASE : revision, checkoutRevision: revision,
    tree: exercisedTree, checkoutTree: tree, status,
    sourceMode: base ? 'git-show base overrides for all three modified existing product modules' : 'assigned worktree',
    host: process.env.COMPUTERNAME, browser: 'headless Chrome', receipts }, null, 2))
  console.log(`PASS ${receipts.length} compact-task receipts (${base ? 'base' : 'final'})`)
  passed = true
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), await currentPage.locator('body').innerText()).catch(() => undefined)
  }
  throw error
} finally {
  await browser.close()
  if (passed && process.env.FINANCE_COMPACT_INSPECT === '1') {
    console.log('Inspection ready; browser closed, source server held. Send newline to stop.')
    process.stdin.resume()
    await new Promise(resolve => process.stdin.once('data', resolve))
  }
  await server.close()
}

