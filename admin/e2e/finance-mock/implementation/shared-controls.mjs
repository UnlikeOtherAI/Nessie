import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from './business-server.mjs'

const baseRevision = 'f1aaa86f7885b083d7985d2f318b73110f2dbf4f'
const base = process.env.FINANCE_CONTROLS_BASE === '1'
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const revision = base ? baseRevision : git('rev-parse', 'HEAD')
const output = resolve(process.env.FINANCE_EVIDENCE_DIR
  ?? 'D:/BuildArtifacts/nessie/finance-completeness-20261107/dependent/shared-controls', base ? 'before' : 'after',
  new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-'))
await mkdir(output, { recursive: true })
const pinnedFiles = new Set(git('ls-tree', '-r', '--name-only', baseRevision).split('\n'))
const server = await startBusinessServer({ cacheName: `shared-controls-${base ? 'base' : 'after'}`,
  plugins: base ? [{ name: 'actual-finance-controls-base', enforce: 'pre', load(id) {
    const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
    const source = /\.tsx?$/.test(path) && (path.startsWith('admin/src/components/features/finance/')
      || path === 'admin/src/components/primitives/Checkbox.tsx')
    const locale = /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)
    if (pinnedFiles.has(path) && (source || locale)) {
      return execFileSync('git', ['show', `${baseRevision}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
    }
  } }] : [] })
const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
assert.ok(health.ok && (await health.text()).includes('@vite/client'))
const browser = await launchBrowser()
const receipts = [], errors = [], requests = [], consoleErrors = []
let active
const capture = async (page, name, details = {}) => {
  await page.evaluate(() => document.fonts.ready)
  const path = resolve(output, `${name}.png`)
  await page.screenshot({ path, animations: 'disabled' })
  const body = page.locator('.admin-page-body')
  const scroll = await body.evaluate(node => ({ top: node.scrollTop, maximum: node.scrollHeight - node.clientHeight }))
  let bottomPath
  if (scroll.maximum > scroll.top + 2) {
    await body.evaluate(node => { node.scrollTop = node.scrollHeight })
    bottomPath = resolve(output, `${name}-bottom.png`)
    await page.screenshot({ path: bottomPath, animations: 'disabled' })
    await body.evaluate((node, top) => { node.scrollTop = top }, scroll.top)
  }
  const horizontalSegments = []
  for (const viewport of await page.locator('.admin-expandable-table__viewport').all()) {
    if (await viewport.evaluate(node => node.scrollWidth > node.clientWidth + 1)) {
      await viewport.evaluate(node => { node.scrollLeft = node.scrollWidth })
      const rightPath = resolve(output, `${name}-right-${horizontalSegments.length}.png`)
      await page.screenshot({ path: rightPath, animations: 'disabled' })
      horizontalSegments.push(rightPath)
      await viewport.evaluate(node => { node.scrollLeft = 0 })
    }
  }
  const geometry = await page.evaluate(() => ({ width: innerWidth,
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
    bodyOverflow: [...document.querySelectorAll('.admin-page-body')].some(body => body.scrollWidth > body.clientWidth + 1),
    clippedTitle: [...document.querySelectorAll('h1')].some(node => node.scrollWidth > node.clientWidth + 1
      || node.scrollHeight > node.clientHeight + 1),
    theme: document.documentElement.dataset.theme,
    smallControls: [...document.querySelectorAll('button[data-finance-node], .finance-field .admin-input, '
      + '[data-finance-screen] .admin-page-footer button, [data-finance-screen] .admin-page-footer select')]
      .filter(node => node.getClientRects().length && node.getBoundingClientRect().height < 43.5)
      .map(node => node.id || node.getAttribute('data-finance-node')),
    fieldRows: [...document.querySelectorAll('.finance-field-row')].map(row =>
      [...row.querySelectorAll('.admin-input')].map(input => ({ id: input.id, top: input.getBoundingClientRect().top }))),
  }))
  if (!base) {
    assert.equal(geometry.overflow, false, `${name}: document overflow`)
    assert.equal(geometry.bodyOverflow, false, `${name}: page-body overflow`)
    assert.equal(geometry.clippedTitle, false, `${name}: title cropping`)
    assert.deepEqual(geometry.smallControls, [], `${name}: controls below 44px`)
  }
  receipts.push({ name, path, bottomPath, horizontalSegments, scroll, ...geometry, ...details })
}
const contextFor = async (width, locale = 'en-GB') => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale })
  await context.addInitScript(language => localStorage.setItem('nessie.language', language), locale)
  const page = await context.newPage()
  active = page
  page.setDefaultTimeout(15000); page.setDefaultNavigationTimeout(120000)
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
  const ready = async id => {
    await page.locator(`[data-finance-screen="${id}"]`).waitFor()
    await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
    await page.locator('a[href="/finance/transactions"]').waitFor({ state: 'attached' })
    await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode().catch(() => undefined))))
  }
  const start = async (id, theme = 'nessie') => {
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}&theme=${theme}`, { waitUntil: 'domcontentloaded' })
    await ready(id)
  }
  return { context, page, start, ready }
}
try {
  for (const width of [1280, 390]) {
    const { context, page, start, ready } = await contextFor(width)
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Transactions', exact: true }).click()
    await ready('transactions')
    await capture(page, `transactions-entry-${width}`)
    const footer = page.locator('.admin-page-footer')
    const footerBefore = await footer.boundingBox()
    await page.locator('.admin-page-body').evaluate(node => { node.scrollTop = node.scrollHeight })
    assert.deepEqual(await footer.boundingBox(), footerBefore)
    await button('Next page').click()
    await capture(page, `transactions-page-two-${width}`)
    await button('Previous page').click()
    await page.getByLabel('Search transactions', { exact: true }).fill('OL-1082')
    await page.locator('.admin-table-row-open').first().click(); await ready('transaction')
    if (!base) assert.ok(await page.locator('.finance-facts dt').count() >= 5)
    await capture(page, `movement-facts-${width}`)
    await button('Edit transaction').click(); await ready('transaction_edit')
    await page.getByLabel('Note', { exact: true }).fill('Discard this unsaved note')
    await button('Cancel').click(); await ready('transaction')
    assert.equal(await page.getByText('Discard this unsaved note', { exact: true }).count(), 0)
    await capture(page, `movement-cancel-${width}`)
    await page.getByRole('button', { name: /^Back/ }).first().click(); await ready('transactions')
    await button('New transaction').click(); await ready('transaction_new')
    await page.getByLabel('Amount · GBP', { exact: true }).fill('invalid')
    await button('Save transaction').click(); await ready('transaction_new')
    if (!base) assert.equal(await page.getByLabel('Amount · GBP', { exact: true }).getAttribute('aria-invalid'), 'true')
    await capture(page, `transaction-invalid-${width}`)
    await page.getByLabel('Payee or payer', { exact: true }).fill('Long supplier reference · Příliš žluťoučký kůň · Financial services across international offices')
    await page.getByLabel('Amount · GBP', { exact: true }).fill('999999999.99')
    await page.getByLabel('Note', { exact: true }).fill('A long retained note with an unbroken reference ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')
    await button('Save transaction').click(); await ready('transaction')
    await capture(page, `movement-long-facts-${width}`)
    await page.getByRole('button', { name: /^Back/ }).first().click(); await ready('transactions')
    await page.getByLabel('Search transactions', { exact: true }).fill('Long supplier')
    await capture(page, `movement-long-list-${width}`)
    if (width === 1280) {
      for (const intermediate of [768, 1024]) {
        await page.setViewportSize({ width: intermediate, height: 900 })
        const help = page.getByTestId('help-rail').getByRole('button').first()
        if (await help.isVisible()) await help.click()
        await capture(page, `movement-long-list-${intermediate}`)
      }
      await page.setViewportSize({ width, height: 900 })
    }
    await page.getByRole('row').filter({ hasText: 'Long supplier reference' }).press('Enter')
    await ready('transaction')
    await page.getByRole('button', { name: /^Back/ }).first().click(); await ready('transactions')
    await start('schedule_custom')
    await page.getByLabel('Every', { exact: true }).fill('0')
    await button('Save schedule').click()
    if (!base) assert.equal(await page.getByLabel('Every', { exact: true }).getAttribute('aria-invalid'), 'true')
    await capture(page, `schedule-invalid-${width}`)
    await page.getByLabel('Every', { exact: true }).fill('7')
    await button('Save schedule').click(); await ready('schedule_custom_saved')
    await capture(page, `schedule-recovered-${width}`)
    for (const id of ['receipt_ready_linked', 'income_saved', 'invoice', 'supplier_new', 'supplier_bill', 'upload',
      'account_history', 'import_preview', 'agent_file', 'agent_send', 'receipt_delete', 'report_income', 'report_activity', 'transaction_calendar']) {
      if (id === 'receipt_ready_linked') {
        await start('receipt_review')
        await button('Mark ready').click(); await ready(id)
      } else if (id === 'income_saved') {
        await start('income_new')
        await button('Record income').click(); await ready(id)
        if (!base) await page.locator('.finance-facts').waitFor()
      } else await start(id)
      await capture(page, `${id}-${width}`)
      if (!base && id === 'report_activity') {
        assert.equal(await page.locator('.finance-calendar table').evaluate(table => table.scrollWidth <= table.clientWidth + 1), true)
      }
      if (id === 'transaction_calendar') {
        const day = page.locator('[data-finance-node="button_3636"]')
        await day.click(); await ready('transactions_calendar_day')
        await page.getByText('OfficeLab', { exact: false }).first().waitFor()
        const dayText = await page.locator('[data-finance-screen="transactions_calendar_day"]').innerText()
        assert.ok(dayText.includes('2026-11-02'))
        assert.ok(!dayText.includes('2026-11-01') && !dayText.includes('2026-11-03'))
        await capture(page, `calendar-chosen-day-${width}`)
      }
      if (id === 'receipt_delete') {
        await button('Keep receipt').click(); await ready('receipt_edit_ready')
      }
      if (id === 'upload') {
        if (!base) {
          const save = page.locator('button[data-finance-node="receipt-files-save"]')
          assert.equal(await save.evaluate(node => node.matches('.admin-button-primary')
            && Boolean(node.closest('.finance-form-actions'))), true)
          const cancel = page.locator('button[data-finance-node="receipt-files-cancel"]')
          const [saveBox, cancelBox] = await Promise.all([save.boundingBox(), cancel.boundingBox()])
          assert.ok(saveBox.x > cancelBox.x && Math.abs(saveBox.y - cancelBox.y) <= 1)
        }
        const filename = `Travel-${'LongUnbrokenReference'.repeat(6)}.pdf`
        await page.locator('input[type="file"]').setInputFiles({ name: filename, mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4\n1 0 obj <</Type/Catalog>> endobj\n%%EOF') })
        await page.getByText(filename, { exact: false }).first().waitFor()
        await capture(page, `upload-selected-${width}`)
      }
    }
    // Inspect the retained browser session synchronously, without reloading away the live retirement check.
    await start('transaction_new')
    await page.getByLabel('Payee or payer', { exact: true }).fill('Retire this financial record')
    await button('Save transaction').click(); await ready('transaction')
    const retired = await page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      let epoch, existed
      updateFinanceMock(current => {
        epoch = current.epoch
        existed = Object.values(current.records.movements).some(item => item.payee === 'Retire this financial record')
        return current
      })
      window.__financeFixtureRetireTeam()
      let result
      updateFinanceMock(current => {
        result = { existed, epochAdvanced: current.epoch > epoch,
          retainedRecord: Object.values(current.records.movements).some(item => item.payee === 'Retire this financial record') }
        return current
      })
      return result
    })
    assert.deepEqual(retired, { existed: true, epochAdvanced: true, retainedRecord: false })
    await context.close()
  }
  for (const width of [768, 1024]) for (const theme of ['nessie', 'midnight']) {
    const { context, page, start } = await contextFor(width)
    for (const id of ['transactions', 'transaction_new', 'report_income', 'report_activity', 'receipt_delete']) {
      await start(id, theme)
      if (!base && id === 'transaction_new') {
        const [amount, date] = await Promise.all(['finance-input_621', 'finance-input_622']
          .map(id => page.locator(`[id="${id}"]`).boundingBox()))
        assert.ok(Math.abs(amount.y - date.y) <= 1, 'Amount and Date share their baseline')
      }
      await capture(page, `${id}-${width}-${theme}`)
    }
    await context.close()
  }
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']) {
    const { context, page, start } = await contextFor(390, locale)
    for (const id of ['transactions', 'schedule_weekly']) {
      await start(id, 'midnight')
      if (id === 'schedule_weekly') {
        await page.getByLabel('Monday', { exact: true }).uncheck()
        await page.getByLabel('Wednesday', { exact: true }).uncheck()
        await page.getByRole('button', { name: 'Save schedule', exact: true }).click()
        if (!base) {
          assert.equal(await page.getByLabel('Monday', { exact: true }).getAttribute('aria-invalid'), 'true')
          assert.equal(await page.getByLabel('Every number of weeks', { exact: true }).getAttribute('aria-invalid'), null)
          assert.equal(await page.locator('#finance-schedule-weekdays-error').count(), 1)
          assert.equal(await page.getByLabel('Wednesday', { exact: true }).getAttribute('aria-describedby'),
            'finance-schedule-weekdays-error')
        }
      }
      await capture(page, `${id}-390-midnight-${locale}`, { locale })
    }
    await context.close()
  }
  assert.deepEqual(errors, []); assert.deepEqual(requests, []); assert.deepEqual(consoleErrors, [])
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ baseRevision, revision,
    tree: git('rev-parse', `${revision}^{tree}`), dirty: git('status', '--porcelain'),
    source: base ? 'git-show loader at the actual integration base' : 'current worktree',
    host: process.env.COMPUTERNAME, node: process.version, browser: browser.version(),
    errors, requests, consoleErrors, receipts }, null, 2))
  console.log(`${base ? 'Base' : 'Implementation'} shared controls: ${receipts.length} captures, no Finance API/runtime errors: ${output}`)
} catch (error) {
  if (active && !active.isClosed()) {
    await active.screenshot({ path: resolve(output, 'failure.png') })
    await writeFile(resolve(output, 'failure.txt'), JSON.stringify({ error: String(error), errors, requests,
      consoleErrors, body: await active.locator('body').innerText(), receipts }, null, 2))
  }
  throw error
} finally { await browser.close(); await server.close() }
