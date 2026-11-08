import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
import { LEDGER_BASE, startLedgerIntegrityServer } from './ledger-integrity-server.mjs'

const base = process.env.FINANCE_LEDGER_BASE === '1'
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()
const exercised = base ? LEDGER_BASE : revision
const tree = execFileSync('git', ['rev-parse', `${exercised}^{tree}`], { encoding: 'utf8' }).trim()
await mkdir(output, { recursive: true })
let server, browser, active
const receipts = []
try {
  server = await startLedgerIntegrityServer(base)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    console.log(`${base ? 'Required base' : 'Final'} ledger flows at ${width}px`)
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage(), errors = [], requests = []
    active = page; page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (/\/api\//.test(request.url())) requests.push(request.url()) })
    const at = async id => {
      await page.locator(`[data-finance-screen="${id}"]:not([inert])`).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
      await page.evaluate(() => document.fonts.ready)
    }
    const start = async () => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu&assistant=1`, { timeout: 120000 })
      await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
    }
    const click = async (label, destination) => {
      await page.getByRole('button', label === 'Back' ? { name: /^Back from / } : { name: label, exact: true }).click()
      if (destination) await at(destination)
    }
    const menu = async label => {
      if (width === 390 && !await page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) {
        await click('Finance menu')
      }
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: label, exact: true }).click()
      await at(label === 'Scheduled entries' ? 'schedules' : label.toLowerCase())
    }
    const field = label => page.getByLabel(label, { exact: true })
    const body = () => page.locator('[data-finance-screen]:not([inert])').last()
    const row = async text => {
      const search = field('Search transactions')
      if (await search.isVisible()) await search.fill(text)
      await page.getByRole('button', { name: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click()
    }
    const capture = async name => {
      await page.mouse.move(0, 0)
      const scrollers = page.locator('.admin-page-body:visible, [role="dialog"] .overflow-y-auto:visible')
      await scrollers.evaluateAll(items => items.forEach(item => { item.scrollTop = 0 }))
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      await scrollers.evaluateAll(items => items.forEach(item => { item.scrollTop = item.scrollHeight }))
      await page.screenshot({ path: resolve(output, `${name}-lower-${width}.png`), animations: 'disabled' })
      receipts.push({ name, width, text: await body().innerText(), screenshots: [`${name}-${width}.png`,
        `${name}-lower-${width}.png`] })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    }
    const inspect = () => page.evaluate(async () => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
      .execute({}, { signal: new AbortController().signal }))

    await start(); await menu('Transactions')
    await click('Transfer money between accounts', 'transfer_new')
    await field('Date').fill('2026-11-08'); await field('Fee · GBP').fill('0.00')
    await click('Review transfer', 'transfer_confirm'); await capture('transfer-reviewed')
    await click('Edit amounts', 'transfer_new')
    assert.equal(await field('Amount sent · GBP').inputValue(), '100.00')
    await click('Review transfer', 'transfer_confirm'); await click('Record transfer', 'transfer')
    await capture('transfer-owner')
    await menu('Reports'); await field('To').fill('2026-11-30')
    await click('View activity heatmap', 'report_activity'); await click('Inspect transactions', 'transactions')
    await row('Main account → Euro account'); await at(base ? 'transaction' : 'transfer')
    await capture('report-transfer-doorway')
    if (base) {
      await click('Edit transaction', 'transaction_edit')
      await field('Amount · GBP').fill('101.00'); await click('Save changes', 'transaction')
      await capture('report-isolated-edit')
      assert.match(await body().innerText(), /101\.00/)
      receipts.push({ width, reproducedDefect: 'PF02-01 report transfer opens generic edit and saves isolated 101 GBP' })
    } else {
      await click('Edit linked transfer', 'transfer_new')
      await field('Amount sent · GBP').fill('NaN'); await click('Review transfer', 'transfer_new')
      await page.getByRole('alert').waitFor(); await capture('transfer-invalid')
      await field('Amount sent · GBP').fill('101.00'); await field('Amount received · EUR').fill('116.15')
      await click('Review transfer', 'transfer_confirm'); await click('Edit amounts', 'transfer_new')
      await click('Back', 'transactions')
      await row('Main account → Euro account'); await at('transfer')
      assert.match(await body().innerText(), /100\.00/)
      await click('Edit linked transfer', 'transfer_new')
      assert.equal(await field('Amount sent · GBP').inputValue(), '100.00')
      await field('Amount sent · GBP').fill('101.00'); await field('Amount received · EUR').fill('116.15')
      await click('Review transfer', 'transfer_confirm'); await click('Record transfer', 'transfer')
      assert.match(await body().innerText(), /101\.00/); assert.match(await body().innerText(), /116\.15/)
      await capture('report-isolated-edit')
      await click('Remove linked transfer', 'transaction_delete'); await capture('paired-remove')
      await click('Keep transaction', 'transfer')
      await click('Remove linked transfer', 'transaction_delete'); await click('Remove both entries and fee', 'transactions')
      await field('Search transactions').fill('Main account → Euro account')
      assert.equal(await page.getByRole('button', { name: /Main account → Euro account/ }).count(), 0)
      receipts.push({ width, flow: 'report-owned pair invalid/edit/Back/reopen/commit/Keep/paired retirement' })
    }

    await start(); await menu('Transactions'); await click('New transaction', 'transaction_new')
    await field('Payee or payer').fill('Late October charge'); await field('Amount · GBP').fill('10.00')
    await field('Date').fill('2026-10-31'); await click('Save transaction', base ? 'transaction' : 'transaction_new')
    await capture('backdated-charge')
    if (base) {
      await menu('Accounts'); await row('Main account'); await at('account')
      await click('Reconcile account', 'reconcile'); await field('Closing balance · GBP').fill('12335.67')
      await click('Start matching', 'reconcile_match'); await click('Match remaining refund', 'reconcile_ready')
      await click('Finish reconciliation', 'statement'); await capture('november-completed')
      receipts.push({ width,
        reproducedDefect: 'PF02-02 late Oct31 -10 accepted then November completed at 12335.67' })
    } else {
      await page.getByRole('alert').filter({ hasText: 'completed statement' }).waitFor()
      const observed = await inspect()
      assert.equal(observed.status, 'observed')
      assert.ok(observed.value.controls.some(item => item.name === 'Review and reopen statement'))
      receipts.push({ width, webmcp: observed.value.controls.map(item => ({ name: item.name, operations: item
        .operations })) })
      await click('Review and reopen statement', 'reconcile_reopen'); await capture('reopen-review')
      await click('Keep reconciled', 'transaction_new')
      assert.equal(await field('Amount · GBP').inputValue(), '10.00')
      await click('Review and reopen statement', 'reconcile_reopen'); await field('Reason').fill(' ')
      await click('Reopen statement', 'reconcile_reopen'); await page.getByRole('alert').waitFor()
      await capture('reopen-invalid'); await field('Reason').fill('Missed October charge reviewed')
      await click('Reopen statement', 'transaction_new'); await click('Save transaction', 'transaction')
      await menu('Accounts'); await row('Main account'); await at('account')
      await click('Reconcile account', 'reconcile'); await field('Statement date').fill('2026-10-31')
      await field('Closing balance · GBP').fill('12869.07'); await click('Start matching', 'reconcile_match')
      await capture('october-repair-matching'); await click('Review matching', 'reconcile_ready')
      await click('Finish reconciliation', 'statement')
      assert.match(await body().innerText(), /12869\.07|12,869\.07/)
      await capture('october-repaired')
      await menu('Accounts'); await row('Main account'); await at('account')
      await click('Reconcile account', 'reconcile'); await field('Statement date').fill('2026-11-03')
      await field('Closing balance · GBP').fill('12335.67'); await click('Start matching', 'reconcile_match')
      await click('Match remaining refund', 'reconcile_ready'); await click('Finish reconciliation', 'statement')
      assert.match(await body().innerText(), /Opening anchor: 12869\.07 GBP/)
      await capture('november-completed')
      receipts.push({ width, flow: 'Oct31 -10 rejected, Cancel, empty reason rejected, explicit reopen, chronological repair' })
    }

    await start(); await menu('Accounts'); await row('Main account'); await at('account')
    await click('Reconcile account', 'reconcile'); await click('Start matching', 'reconcile_match')
    await capture('ordinary-november-matching'); await click('Match remaining refund', 'reconcile_ready')
    await click('Finish reconciliation', 'statement'); await capture('ordinary-november-complete')
    assert.match(await body().innerText(), /12,345\.67/)
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ mode: base ? 'actual-base-characterization' : 'acceptance',
    cwd: REPO_ROOT, exercised, tree, harnessRevision: revision, dirty, receipts }, null, 2))
  console.log(`${receipts.length} ${base ? 'base characterization' : 'acceptance'} receipts recorded`)
} catch (error) {
  if (active) {
    await active.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await active.locator('body').innerText()}`).catch(() => {})
  }
  throw error
} finally { await browser?.close(); await server?.close() }
