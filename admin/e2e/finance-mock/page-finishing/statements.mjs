import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { relative } from 'node:path'
import { createHash } from 'node:crypto'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from '../implementation/business-server.mjs'

const base = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const phase = process.env.FINANCE_STATEMENTS_PHASE ?? 'after'
const output = resolve(process.env.FINANCE_EVIDENCE_DIR, phase)
await mkdir(output, { recursive: true })
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const baseModules = new Map()
const server = await startBusinessServer({ cacheName: `statements-${phase}`,
  immutableRevision: phase === 'before' ? base : undefined,
  plugins: phase === 'before' ? [{ name: 'statements-complete-base-proof', enforce: 'pre', load(id) {
    const path = relative(process.cwd(), id.split('?')[0]).replaceAll('\\', '/')
    if (/^admin\/src\/components\/features\/finance\/.*\.tsx?$/.test(path)
      || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)) {
      const source = execFileSync('git', ['show', `${base}:${path}`], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
      baseModules.set(path, createHash('sha256').update(source).digest('hex'))
      return source
    }
  } }] : [] })
server.config.server.preTransformRequests = false
const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
assert.ok(health.ok && (await health.text()).includes('@vite/client'))
console.log(`Statements ${phase}: HTTP and @vite/client verified on 6817`)
const browser = await launchBrowser()
const receipts = []
let currentPage
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, locale: 'en-GB' })
    const page = await context.newPage()
    currentPage = page
    page.setDefaultTimeout(30000)
    page.setDefaultNavigationTimeout(180000)
    const errors = [], requests = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const active = id => page.locator(`[data-finance-screen="${id}"]`).filter({ visible: true }).last()
    const at = async id => {
      await active(id).waitFor()
      await active(id).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await page.evaluate(async () => {
        await document.fonts.ready
        await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
        await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity)
          .map(a => a.finished.catch(() => undefined)))
      })
    }
    const start = async (id, assistant = false) => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}${assistant ? '&assistant=1' : ''}`,
        { waitUntil: 'domcontentloaded' })
      await at(id)
    }
    const click = async (name, destination) => {
      await page.getByRole('button', name === 'Back' ? { name: /^Back from / } : { name, exact: true }).click()
      if (destination) await at(destination)
    }
    const capture = async (id, name = id) => {
      await at(id)
      const scroll = await page.getByRole('dialog').count()
        ? page.getByRole('dialog').locator('div.overflow-y-auto').first() : active(id).locator('.admin-page-body')
      const scroller = await scroll.count() ? scroll : active(id)
      const dimensions = await scroller.evaluate(element => ({ height: element.clientHeight,
        total: element.scrollHeight }))
      const captures = []
      for (let offset = 0; offset < dimensions.total; offset += Math.max(1, dimensions.height - 80)) {
        await scroller.evaluate((element, top) => { element.scrollTop = top }, offset)
        const top = await scroller.evaluate(element => element.scrollTop)
        const file = `${name}-${width}-${captures.length}.png`
        await page.screenshot({ path: resolve(output, file), animations: 'disabled' })
        captures.push({ file, top })
        if (top + dimensions.height >= dimensions.total - 1) break
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, name)
      receipts.push({ id, state: name, width, dimensions, captures, text: await active(id).innerText() })
      console.log(`${phase}: ${name} ${width} (${captures.length} segments)`)
    }
    const records = () => page.evaluate(async () => {
      let value
      ;(await import('/src/components/features/finance/mock-store.ts')).updateFinanceMock(current => {
        value = current.records
        return current
      })
      return value
    })
    const chooseFile = async (name = 'november.csv') => page.locator('input[type=file]').setInputFiles({ name,
      mimeType: name.endsWith('.xlsx') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv',
      buffer: Buffer.from('Booking date,Amount,Description,Reference\n03/11/2026,-64.00,Studio Cleaners,NOV-cleaners') })
    const prepare = async () => {
      await start('transactions')
      await click('Import a statement', 'import_upload')
      await chooseFile()
      await click('Preview file', 'import_mapping')
    }
    // Matching actual-base inputs, including materially different validation and recovery states.
    for (const id of ['import_confirm', 'import_confirm_corrected', 'import_corrected', 'import_currency_error',
      'import_duplicate_included', 'import_errors', 'import_eur', 'import_excluded_confirm',
      'import_preview', 'import_row_excluded', 'import_saved_mapping', 'import_sheet', 'import_template',
      'reconcile', 'reconcile_card', 'reconcile_card_ready', 'reconcile_eur', 'reconcile_eur_ready',
      'reconcile_match', 'reconcile_ready', 'reconcile_reopen', 'statement']) {
      await start(id)
      await capture(id)
    }
    await start('statements')
    await page.getByRole('button', { name: /Statement to 2026-10-31/ }).click(); await at('statement')
    // The current list owns October's stored identity even when it uses the canonical statement address.
    await capture('statement', 'statement_october')
    await start('reconcile_match')
    await click('Match remaining refund', 'reconcile_ready')
    await click('Finish reconciliation', 'statement')
    await capture('statement', 'statement-complete')
    await click('Correct a reconciled entry', 'locked_transaction')
    await click('Review and reopen statement', 'reconcile_reopen')
    await capture('reconcile_reopen', 'reconcile-reopen-complete')
    await page.getByLabel('Reason', { exact: true }).fill('')
    await click('Reopen statement', 'reconcile_reopen')
    await capture('reconcile_reopen', 'reconcile-reopen-invalid')
    await prepare()
    await click('Continue to review', 'import_preview')
    await click('Fix invalid row', 'import_errors')
    await page.getByLabel('Correct date', { exact: true }).fill('')
    await click('Apply correction to preview', 'import_errors')
    await capture('import_errors', 'import-errors-invalid')
    await page.getByLabel('Correct date', { exact: true }).fill('2026-11-04')
    await click('Apply correction to preview', 'import_corrected')
    await click('Review 6 ready rows', 'import_confirm_corrected')
    await click('Import 6 transactions', 'import_result')
    await capture('import_result')
    await click('View imported transactions', 'transactions')
    await page.getByLabel('Search transactions', { exact: true }).fill('Studio Cleaners')
    await page.getByRole('button', { name: /Studio Cleaners/ }).first().click()
    await at('transaction')
    await click('Edit transaction', 'transaction_edit')
    await page.getByLabel('Amount · GBP', { exact: true }).fill('65.00')
    await click('Save changes', 'transaction')
    await page.getByRole('tab', { name: 'History', exact: true }).click()
    await at('transaction_history')
    await click('Open import batch', 'import_result')
    await click('Undo this import', 'import_undo')
    await capture('import_undo')
    const retainedBefore = (await records()).ledger
    await click('Keep all entries', 'import_result')
    assert.deepEqual((await records()).ledger, retainedBefore)
    await click('Undo this import', 'import_undo')
    await click('Remove 5 unchanged entries', 'import_undo_result')
    const retainedRow = active('import_undo_result').getByRole('button', { name: /Studio Cleaners/ })
    assert.ok(await retainedRow.evaluate(node => {
      const box = node.getBoundingClientRect()
      return box.width >= 200 && box.height < 200
    }), 'The retained imported record has a readable, clickable layout')
    await page.getByRole('button', { name: /Studio Cleaners/ }).click(); await at('transaction')
    assert.ok((await active('transaction').innerText()).includes('65.00'))
    await click('Back', 'import_undo_result')
    receipts.push({ width, flow: 'ordinary import correction, committed result, later edit, Undo keep/remove',
      result: await active('import_undo_result').innerText() })
    await start('reconcile')
    await page.getByLabel('Closing balance · GBP', { exact: true }).fill('NaN')
    await click('Start matching', 'reconcile')
    await capture('reconcile', 'reconcile-invalid')
    for (const [id, label, value, submit, state] of [
      ['import_template', 'Template name', '', 'Save and return', 'import-template-invalid'],
      ['import_mapping', 'Date format', 'YYYY-MM-DD', 'Continue to review', 'import-mapping-invalid'],
      ['import_sheet', 'Header row', '2', 'Use this worksheet', 'import-sheet-invalid'],
      ['reconcile_eur', 'Closing balance · EUR', 'NaN', 'Review matched balance', 'reconcile-eur-invalid'],
      ['reconcile_card', 'Statement date', '', 'Review matched balance', 'reconcile-card-invalid'],
      ['import_upload', 'Destination account', 'Main account · GBP', 'Preview file', 'import-upload-invalid'],
    ]) {
      await start(id)
      const field = page.getByLabel(label, { exact: true })
      if (await field.evaluate(node => node.tagName === 'SELECT')) await field.selectOption(value)
      else await field.fill(value)
      await click(submit, id)
      await capture(id, state)
    }
    if (phase === 'after') {
      const { statementFlows } = await import('./statements-flows.mjs')
      await statementFlows({ page, width, start, at, click, capture, records, prepare, chooseFile, receipts })
    }
    assert.deepEqual(errors, [], 'runtime errors')
    assert.deepEqual(requests, [], 'Finance API requests')
    receipts.push({ width, flow: 'runtime and network', errors, requests })
    await context.close()
  }
  const assignments = JSON.parse(await readFile('docs/testing/finance-mock/completeness-20261107/layout/assignments.json'))
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ base, sourceRevision: phase === 'before' ? base : git('rev-parse', 'HEAD'),
    sourceTree: git('rev-parse', `${phase === 'before' ? base : 'HEAD'}^{tree}`), checkoutRevision: git('rev-parse', 'HEAD'),
    status: git('status', '--porcelain'), host: process.env.COMPUTERNAME, browser: 'headless Chrome',
    immutableBaseModules: Object.fromEntries(baseModules),
    assignedPages: assignments.groups.filter(group => ['11', '12'].includes(group.id)).flatMap(group => group.ids), receipts }, null, 2))
  console.log(`PASS statements ${phase}: ${receipts.length} receipts`)
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), await currentPage.locator('body').innerText()).catch(() => undefined)
    await writeFile(resolve(output, 'failure-dom.json'), JSON.stringify(await currentPage.locator(
      '.finance-records, .finance-records *, [data-finance-node="button_1299"]').evaluateAll(nodes => nodes.map(node => {
      const box = node.getBoundingClientRect(), css = getComputedStyle(node)
      return { tag: node.tagName, id: node.getAttribute('data-finance-node'), className: node.className,
        text: node.textContent?.slice(0, 120), x: box.x, y: box.y, width: box.width, height: box.height,
        display: css.display, visibility: css.visibility, overflow: css.overflow, position: css.position,
        transform: css.transform, zIndex: css.zIndex }
    })), null, 2)).catch(() => undefined)
  }
  throw error
} finally {
  await browser.close()
  await server.close()
}
