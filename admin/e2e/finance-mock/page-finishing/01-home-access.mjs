import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'

const requiredBase = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const base = process.env.FINANCE_HOME_ACCESS_BASE === '1'
const output = process.env.FINANCE_EVIDENCE_DIR
assert.ok(output, 'Set external FINANCE_EVIDENCE_DIR')
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const revision = base ? requiredBase : git('rev-parse', 'HEAD')
const sourcePaths = ['home-projection.ts', 'retail-projection.ts'].map(name =>
  `admin/src/components/features/finance/${name}`)
const sourceHashes = Object.fromEntries(await Promise.all(sourcePaths.map(async path => [path,
  createHash('sha256').update(base ? git('show', `${requiredBase}:${path}`) : await readFile(resolve(REPO_ROOT, path))).digest('hex')])) )
const assigned = JSON.parse(await readFile(resolve(REPO_ROOT,
  'docs/testing/finance-mock/completeness-20261107/layout/assignments.json'), 'utf8')).groups.find(group => group.id === '01').ids
// Run both immutable base and final in one owned mutex slot, with no overlapping servers or browsers.
if (!base) execFileSync(process.execPath, [resolve(REPO_ROOT, 'admin/e2e/finance-mock/page-finishing/01-home-access.mjs')], {
  cwd: REPO_ROOT, env: { ...process.env, FINANCE_HOME_ACCESS_BASE: '1', FINANCE_EVIDENCE_DIR: resolve(output, '../before') },
  stdio: 'inherit',
})
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ cacheName: `home-access-${base ? 'before' : 'after'}`,
  immutableRevision: base ? requiredBase : undefined })
let browser, active
const captures = [], flows = [], pages = [], errors = [], requests = []
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=', 'base64')
try {
  const response = await fetch(`${ADMIN_URL}/e2e/finance-mock/entry.html`)
  assert.equal(response.status, 200); assert.match(await response.text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', acceptDownloads: true })
    const page = await context.newPage(); active = page; page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]`).last()
    const settle = async () => {
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
      await page.evaluate(async () => { await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
    }
    const wait = async id => { await screen(id).waitFor(); await settle() }
    const click = label => page.getByRole('button', { name: label, exact: true }).click()
    const field = (id, value) => page.locator(`#finance-${id}`).fill(value)
    const row = text => page.getByRole('row').filter({ hasText: text })
      .or(page.getByRole('button').filter({ hasText: text })).first().click()
    const start = async (path, extra = '') => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html?${extra}${path ? `&path=${encodeURIComponent(path)}` : ''}`,
        { waitUntil: 'domcontentloaded', timeout: 180000 })
      if (!path) {
        await page.getByRole('navigation', { name: 'Main navigation', exact: true })
          .getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true }).click()
        if (width === 390) await page.getByRole('navigation', { name: 'Finance', exact: true })
          .getByRole('link', { name: 'Overview', exact: true }).click()
        await wait('overview')
      }
    }
    const menu = async label => {
      const tasks = page.locator('[role="dialog"]').filter({ has: page.locator('[data-finance-task]') })
        .filter({ visible: true })
      for (let depth = 0; depth < 8 && await tasks.count(); depth++) {
        await page.keyboard.press('Escape')
        await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
        await page.locator('[data-finance-task]').waitFor({ state: 'hidden' })
      }
      assert.equal(await tasks.count(), 0, 'Close the real task before using the background menu')
      const nav = page.getByRole('navigation', { name: 'Finance', exact: true })
      if (width === 390 && !await nav.isVisible()) await click('Finance menu')
      await nav.getByRole('link', { name: label, exact: true }).click()
    }
    const capture = async (name, id) => {
      await wait(id); await page.mouse.move(0, 0)
      const foreground = await page.getByRole('dialog').count() ? page.getByRole('dialog').last() : screen(id)
      const scroller = foreground.locator('.admin-page-body').first()
      const scroll = await scroller.count() ? scroller : foreground.locator('[class*="overflow-y-auto"]').first()
      const dimensions = await scroll.count() ? await scroll.evaluate(node => ({ height: node.clientHeight, total: node.scrollHeight }))
        : { height: 900, total: 900 }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
      assert.equal(overflow, false, name)
      const segments = []
      for (let offset = 0; offset < dimensions.total; offset += Math.max(1, dimensions.height - 60)) {
        if (await scroll.count()) await scroll.evaluate((node, top) => { node.scrollTop = top }, offset)
        const position = await scroll.count() ? await scroll.evaluate(node => node.scrollTop) : 0
        const filename = `${name}-${width}-${segments.length}.png`
        await page.screenshot({ path: resolve(output, filename), animations: 'disabled' })
        segments.push({ filename, position, sha256: createHash('sha256').update(await readFile(resolve(output, filename))).digest('hex') })
        if (position + dimensions.height >= dimensions.total - 1) break
      }
      captures.push({ name, id, width, dimensions, segments, text: await foreground.innerText(), overflow })
      if (await scroll.count()) await scroll.evaluate(node => { node.scrollTop = 0 })
    }
    const record = name => flows.push({ name, width })

    await start(); await capture('overview', 'overview')
    if (!base) {
      const metrics = screen('overview').locator('.finance-metrics')
      await metrics.waitFor()
      const boxes = await metrics.getByRole('button').evaluateAll(nodes => nodes.map(node => {
        const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, height: box.height, width: box.width }
      }))
      assert.equal(boxes.length, 4)
      assert.ok(boxes.every(box => Math.abs(box.height - boxes[0].height) < 1), 'Equal metric heights')
      if (width === 390) assert.ok(boxes[0].y === boxes[1].y && boxes[2].y > boxes[0].y, 'Two phone columns')
      for (const [label, destination] of [['Needs review', 'review_queue'], ['To reconcile', 'reconcile'],
        ['Due from customers', 'invoices'], ['Due to suppliers', 'payables']]) {
        await screen('overview').getByRole('button', { name: new RegExp(`^${label}`) }).click(); await wait(destination)
        await menu('Overview'); await wait('overview')
      }
      record('All four canonical metric doorways')
      await click('Change overview'); await wait('overview_customise')
      await page.getByRole('checkbox', { name: 'Account balances', exact: true }).check()
      await click('Cancel'); await wait('overview'); await click('Change overview')
      assert.equal(await page.getByRole('checkbox', { name: 'Account balances', exact: true }).isChecked(), false)
      await page.getByRole('checkbox', { name: 'Account balances', exact: true }).check()
      await click('Save overview'); await wait('overview')
      await screen('overview').getByRole('heading', { name: 'Account balances', exact: true }).waitFor()
      await click('Change overview'); await click('Restore default'); await click('Save overview'); await wait('overview')
      record('Overview Save, Cancel, reopen and defaults retain committed choices')
    }
    await click('Switch team'); await wait('team_switch'); await click('Continue to Retail'); await wait('team_other')
    await click('Start Retail setup'); await wait('retail_empty'); await click('Set up Retail Finance'); await wait('retail_setup')
    await page.locator('#finance-select_1921').selectOption('EUR'); await click('Save Retail preferences'); await wait('retail_configured')
    await menu('Accounts'); await wait('retail_accounts'); await capture('retail-accounts-empty', 'retail_accounts')
    await click('Add account'); await wait('retail_account_new')
    await field('input_3614', ''); await field('input_3616', 'bad'); await click('Create Retail account')
    await wait('retail_account_new'); await capture('retail-account-invalid', 'retail_account_new')
    if (!base) {
      for (const id of ['input_3614', 'input_3616']) {
        const input = page.locator(`#finance-${id}`)
        assert.equal(await input.getAttribute('aria-invalid'), 'true')
        const description = await input.getAttribute('aria-describedby')
        assert.ok(description); assert.ok((await page.locator(`[id="${description}"]`).innerText()).length > 0)
      }
      await click('Cancel'); await wait('retail_accounts'); await click('Add account'); await wait('retail_account_new')
      assert.equal(await page.locator('#finance-input_3614').inputValue(), 'Retail till')
      await page.keyboard.press('Escape'); await wait('retail_accounts'); await click('Add account'); await wait('retail_account_new')
      record('Rejected account fields, Cancel, Escape and fresh reopen')
    }
    await field('input_3614', 'Shop float'); await field('input_3616', '-12.34')
    await page.locator('#finance-select_3615').selectOption('GBP')
    await click('Create Retail account'); await wait('retail_account'); await capture('retail-account', 'retail_account')
    if (!base) {
      await screen('retail_account').locator('dl').waitFor()
      assert.match(await screen('retail_account').locator('dl').innerText(), /Shop float[\s\S]*GBP[\s\S]*-£12.34/)
      await page.getByRole('button', { name: /^Back from/ }).click(); await wait('retail_accounts')
      await row('Shop float'); await wait('retail_account'); await screen('retail_account').locator('dl').waitFor()
      record('Saved account facts and ordinary list/Back/reopen preserve account identity')
    }
    for (const [label, id] of [['Transactions', 'retail_transactions'], ['Invoices', 'retail_invoices'],
      ['Suppliers', 'retail_suppliers'], ['Scheduled entries', 'retail_schedules'], ['Reports', 'retail_reports']]) {
      await menu(label); await wait(id); await capture(`${id.replaceAll('_', '-')}-empty`, id)
      if (!base) assert.match(await screen(id).innerText(), /No .* in Retail yet\./)
    }
    await menu('Receipts'); await wait('retail_receipts'); await capture('retail-receipts-empty', 'retail_receipts')
    await click('Add receipt'); await wait('retail_capture'); await click('Review receipt'); await wait('retail_capture')
    if (!base) { await page.getByRole('alert').waitFor(); await click('Cancel'); await wait('retail_receipts')
      await click('Add receipt'); await wait('retail_capture'); record('Missing original rejection and capture Cancel/reopen') }
    await page.locator('input[type="file"]').setInputFiles({ name: 'shop-selected.png', mimeType: 'image/png', buffer: png })
    await page.getByText('shop-selected.png', { exact: true }).waitFor(); await click('Review receipt'); await wait('retail_receipt_review')
    await click('Mark receipt ready'); await wait('retail_receipt_review')
    if (!base) {
      assert.equal(await page.locator('#finance-retail-supplier').getAttribute('aria-invalid'), 'true')
      assert.equal(await page.locator('#finance-retail-total').getAttribute('aria-invalid'), 'true')
    }
    await field('retail-supplier', 'Parking shop'); await field('retail-total', '5.00')
    await page.locator('#finance-retail-currency').selectOption('GBP')
    await click('Mark receipt ready'); await wait('retail_receipt_ready'); await capture('retail-receipt-ready', 'retail_receipt_ready')
    if (!base) {
      const facts = screen('retail_receipt_ready').locator('dl'); await facts.waitFor()
      assert.match(await facts.innerText(), /Parking shop[\s\S]*2026-11-05[\s\S]*Travel[\s\S]*GBP[\s\S]*£5.00/)
      await click('View original'); await page.getByRole('dialog').waitFor(); await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      const download = page.waitForEvent('download'); await click('Download original'); const saved = await download
      assert.deepEqual(await readFile(await saved.path()), png)
      await menu('Receipts'); await wait('retail_receipts'); await row('shop-selected.png'); await wait('retail_receipt_ready')
      await screen('retail_receipt_ready').locator('dl').waitFor()
      record('Ready facts, original viewer Escape, exact bytes, list/reopen preserve receipt identity')
      await menu('Preferences'); await click('Change reporting currency'); await wait('retail_setup')
      await page.locator('#finance-select_1921').selectOption('CZK'); await click('Cancel'); await wait('retail_preferences')
      await screen('retail_preferences').getByText(/EUR/).waitFor()
      await menu('Accounts'); await row('Shop float'); await wait('retail_account')
      assert.match(await screen('retail_account').locator('dl').innerText(), /GBP[\s\S]*-£12.34/)
      await page.evaluate(() => window.__financeFixtureRetireTeam('home-access-finished'))
      await menu('Receipts'); await wait('retail_receipts')
      assert.equal(await screen('retail_receipts').getByText('shop-selected.png', { exact: true }).count(), 0)
      record('Reporting preference Cancel and real team retirement preserve currency/fences')
      await start('/finance/readonly_finance'); await wait('readonly_finance'); await click('Open shared receipt')
      await wait('permission_readonly'); await click('View original'); await wait('readonly_source')
      await click('View original'); await page.getByRole('dialog').waitFor()
      await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await click('Next page'); await wait('readonly_source_2')
      assert.equal(await screen('readonly_source_2').getByRole('button', { name: 'Download original', exact: true }).count(), 0)
      await click('Return to details'); await wait('permission_readonly')
      record('Read-only original shared viewer, Escape, missing page and details return')
    }
    await context.close()
    if (!base) {
      const sweep = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
      for (const id of assigned) {
        // Fresh tabs have no Retail setup or records. The ordinary flow above exercises those owned details.
        const destination = ({ retail_account: 'retail_accounts', retail_receipt_review: 'retail_receipts',
          retail_receipt_ready: 'retail_receipts', retail_configured: 'retail_setup', retail_capture: 'retail_setup',
          retail_account_new: 'retail_setup' })[id] ?? id
        const current = await sweep.newPage(); active = current
        current.on('pageerror', error => errors.push(String(error)))
        current.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
        await current.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`, { waitUntil: 'domcontentloaded', timeout: 180000 })
        await current.locator(`[data-finance-screen="${destination}"]`).waitFor()
        await current.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
        const text = await current.locator('main').innerText()
        assert.equal(await current.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, id)
        pages.push({ requestedId: id, id: destination, width, text, overflow: false })
        await current.close()
      }
      await sweep.close()
      const shared = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
      const host = await shared.newPage(); active = host
      host.on('pageerror', error => errors.push(String(error)))
      host.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
      await host.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=overview&assistant=1`,
        { waitUntil: 'domcontentloaded', timeout: 180000 })
      await host.locator('[data-finance-screen="overview"] .finance-metrics').waitFor()
      await host.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
      const inspect = () => host.evaluate(async () => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
        .execute({ limit: 100 }, { signal: new AbortController().signal }))
      const inventory = await inspect(); assert.equal(inventory.status, 'observed')
      for (const label of ['Needs review', 'To reconcile', 'Due from customers', 'Due to suppliers']) {
        assert.ok(inventory.value.controls.some(control => control.name.startsWith(label)), `Advertised ${label}`)
      }
      await host.getByRole('button', { name: 'Assistant', exact: true }).click()
      await host.locator('[data-testid="help-rail"]:visible').waitFor()
      await host.evaluate(() => window.__fixtureHistoryBack())
      await host.getByRole('button', { name: 'Change overview', exact: true }).click()
      const overviewDialog = host.getByRole('dialog', { name: 'Choose your overview', exact: true })
      await overviewDialog.waitFor()
      const compact = await inspect(); assert.equal(compact.status, 'observed')
      assert.ok(compact.value.controls.some(control => control.name === 'Account balances'))
      assert.equal(await host.locator('.finance-metrics').getByRole('button').count(), 0, 'Background is inert to accessible controls')
      await host.getByRole('button', { name: 'Cancel', exact: true }).click()
      await overviewDialog.waitFor({ state: 'hidden' })
      flows.push({ name: 'Existing shared Help and WebMCP advertise metrics and active compact-task controls', width,
        overviewControls: inventory.value.controls.length, taskControls: compact.value.controls.length })
      await shared.close()
    }
  }
  assert.deepEqual(errors, []); assert.deepEqual(requests, [])
} catch (error) {
  if (active && !active.isClosed()) {
    await active.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
    await writeFile(resolve(output, 'failure.txt'), `${error}\n${await active.locator('body').innerText()}`)
  }
  throw error
} finally {
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ base, requiredBase, revision,
    tree: git('rev-parse', `${revision}^{tree}`), dirty: git('status', '--porcelain'), sourceHashes,
    host: process.env.COMPUTERNAME, browser: browser?.version(), captures, flows, pages, errors, requests }, null, 2))
  await browser?.close(); await server.close()
}
console.log(`Home/access finishing: ${captures.length} changed states; ${flows.length} flow receipts; ${pages.length} page inspections`)
