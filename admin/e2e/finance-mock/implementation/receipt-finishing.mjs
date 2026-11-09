import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from './business-server.mjs'
import { assertAdvertisedCoverage } from '../../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'

const baseRevision = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const base = process.env.FINANCE_RECEIPT_BASE === '1'
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
await mkdir(output, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const tree = execFileSync('git', ['rev-parse', `${base ? baseRevision : 'HEAD'}^{tree}`], { encoding: 'utf8' }).trim()
const status = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()
const immutableModules = new Map()
const server = await startBusinessServer({ cacheName: `receipt-finishing-${base ? 'base' : 'after'}`,
  plugins: base ? [{ name: 'receipt-finishing-base-proof', enforce: 'pre', load(id) {
    const path = relative(process.cwd(), id.split('?')[0]).replaceAll('\\', '/')
    if (!(/^admin\/src\/components\/features\/finance\/.*\.tsx?$/.test(path)
      || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path))) return
    const content = execFileSync('git', ['show', `${baseRevision}:${path}`], { encoding: 'utf8' })
    immutableModules.set(path, createHash('sha256').update(content).digest('hex'))
    return content
  } }] : [],
  immutableRevision: base ? baseRevision : undefined })
const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
assert.ok(health.ok && (await health.text()).includes('@vite/client'))
const browser = await launchBrowser()
const results = [], captures = []
let currentPage
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    currentPage = page
    page.setDefaultTimeout(20000)
    page.setDefaultNavigationTimeout(180000)
    const errors = [], requests = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]`).last()
    const button = name => page.getByRole('button', { name, exact: true })
    const field = name => page.locator('[data-finance-screen]').last().getByLabel(name, { exact: true })
    const settle = async () => {
      await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations()
        .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
        .map(animation => animation.finished.catch(() => undefined))) })
    }
    const wait = async id => {
      await page.waitForFunction(id => document.querySelector('main[data-pathname]')?.getAttribute('data-pathname')
        === `/finance/${id}`, id)
      await screen(id).waitFor()
      await screen(id).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await settle()
    }
    const start = async (id, assistant = false) => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}${assistant ? '&assistant=1' : ''}`,
        { waitUntil: 'domcontentloaded' })
      await wait(id)
    }
    const click = async (name, id) => { await button(name).click(); await wait(id) }
    const records = () => page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      let result
      updateFinanceMock(session => { result = structuredClone(session.records); return session })
      return result
    })
    const capture = async name => {
      await settle()
      const scroller = page.locator('[role="dialog"]').last()
      const scope = await scroller.count() ? scroller : page.locator('main')
      const targets = await scope.locator('*').evaluateAll(nodes => nodes.filter(node => {
        const style = getComputedStyle(node)
        return ['auto', 'scroll'].includes(style.overflowY) && node.clientHeight > 80
          && node.scrollHeight > node.clientHeight + 4
      }).map((node, index) => { node.dataset.receiptScroll = String(index); return {
        index, height: node.clientHeight, total: node.scrollHeight } }))
      const segments = [{ index: -1, top: 0 }]
      for (const target of targets) for (let top = target.height - 40; top < target.total; top += target.height - 40) {
        segments.push({ index: target.index, top: Math.min(top, target.total - target.height) })
        if (top >= target.total - target.height) break
      }
      for (const [segment, position] of segments.entries()) {
        if (position.index >= 0) await page.locator(`[data-receipt-scroll="${position.index}"]`)
          .evaluate((node, top) => { node.scrollTop = top }, position.top)
        await settle()
        const filename = `${name}-${width}-${segment}.png`
        await page.screenshot({ path: resolve(output, filename), animations: 'disabled' })
        captures.push({ name, width, segment, position, filename, path: await page.locator('main').getAttribute('data-pathname') })
      }
      await page.locator('[data-receipt-scroll]').evaluateAll(nodes => nodes.forEach(node => {
        node.scrollTop = 0; delete node.dataset.receiptScroll
      }))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name)
    }
    const tab = async name => {
      const target = page.getByRole('tab', { name, exact: true })
      if (await target.isVisible()) await target.click()
      else { await page.locator(`button.tabbar-trigger[aria-label*="${name}"]`).click()
        await page.getByRole('option', { name, exact: true }).click() }
    }
    const lineRow = () => page.locator('[data-finance-node="receipt-line-edit:office-paper"]')
    // Ordinary receipt doorway, collection, add/edit, invalid net, Cancel, Back and reopen.
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Receipts', exact: true }).click()
    await wait('receipts')
    await page.getByRole('row').filter({ hasText: 'OfficeLab · OL-1082' }).getByRole('button').click()
    await wait('receipt_review'); await tab('Line items'); await wait('receipt_lines')
    await capture('line-items')
    await click('Add line', 'receipt_line_new'); await capture('line-add')
    await field('Description').fill('Cancelled line')
    await click('Cancel', 'receipt_lines')
    assert.equal((await records()).receipts.byId.office.lines.length, 1)
    await lineRow().click(); await wait('receipt_line_new'); await capture('line-edit')
    if (!base) {
      await field('Net amount').fill('99.00')
      await button('Save line').click()
      assert.equal(await field('Net amount').getAttribute('aria-invalid'), 'true')
      await capture('line-invalid-net')
      await field('Net amount').fill('75.00')
      await field('Quantity').fill('3')
      await field('Unit price · GBP').fill('25.00')
      await field('Tax rate').fill('5%')
    } else {
      // The actual base keeps these authored fields on the collection rather than in its edit dialog.
      await click('Cancel', 'receipt_lines')
      await field('Net amount').fill('99.00')
      await button('Save line items').click(); await page.getByRole('alert').waitFor()
      await capture('line-invalid-net')
      await field('Net amount').fill('75.00')
      await field('Quantity').fill('3')
      await field('Unit price').fill('25.00')
      await field('Tax rate').fill('5%')
    }
    if (base) { await click('Save line items', 'receipt_review'); await tab('Line items'); await wait('receipt_lines') }
    else await click('Save line', 'receipt_lines')
    await capture('line-mismatch')
    await lineRow().click(); await wait('receipt_line_new')
    await field('Description').fill('Not saved')
    await page.keyboard.press('Escape'); await wait('receipt_lines')
    assert.equal((await records()).receipts.byId.office.lines[0].description, 'Paper')
    await lineRow().click(); await wait('receipt_line_new')
    await page.evaluate(() => window.__fixtureHistoryBack()); await wait('receipt_lines')
    {
      await lineRow().click(); await wait('receipt_line_new')
      await button('Remove line').click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Cancel', exact: true }).click()
      assert.equal((await records()).receipts.byId.office.lines.length, 1)
      await button('Remove line').click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Remove line', exact: true }).click()
      await wait('receipt_lines'); await capture('line-empty')
      assert.equal((await records()).receipts.byId.office.lines.length, 0)
      await click('Add line', 'receipt_line_new')
      await field('Description').fill('Replacement')
      await field(base ? 'Unit price' : 'Unit price · GBP').fill('100.00')
      await click('Save line', 'receipt_lines')
      if (!base) await click('Back to receipt', 'receipt_review')
    }
    for (const [id, input, invalid, recovery, valid] of [
      ['receipt_jpy', 'Total · JPY', '1200.50', 'receipt_precision_error', '1501'],
      ['receipt_kwd', 'Total · KWD', '12.3456', 'kwd_precision_error', '13.456'],
    ]) {
      await start('receipts')
      await page.getByRole('row').filter({ hasText: id === 'receipt_jpy' ? 'Tokyo Stationery' : 'Kuwait Supplies' })
        .getByRole('button').click(); await wait(id); await capture(`${id}-review`)
      await field(input).fill(invalid); await button('Mark ready').click()
      await page.getByRole('alert').waitFor(); await capture(`${id}-invalid`)
      if (!base) {
        await click('Check amount', recovery)
        await capture(`${recovery}-invalid`)
        await page.keyboard.press('Escape'); await wait(id)
        assert.equal(await field(input).inputValue(), invalid)
        await click('Check amount', recovery)
        await field(id === 'receipt_jpy' ? 'Total · JPY' : 'Entered total · KWD').fill(valid)
        await click('Review corrected amount', id)
      } else {
        await start(recovery)
        const correctionField = field(id === 'receipt_jpy' ? 'Total · JPY' : 'Entered total · KWD')
        await correctionField.fill(invalid)
        await button(id === 'receipt_jpy' ? 'Correct JPY amount' : 'Use original 12.345 KWD').click()
        await capture(`${recovery}-invalid`)
        await correctionField.fill(valid)
        await click(id === 'receipt_jpy' ? 'Correct JPY amount' : 'Use original 12.345 KWD', id)
      }
      await click('Mark ready', `${id}_ready`)
      assert.ok((await screen(`${id}_ready`).innerText()).includes(valid === '1501' ? '1,501' : valid))
    }
    if (!base) {
      // All 21 assigned compositions at both widths; unchanged pages have DOM evidence, no screenshot churn.
      const assignments = JSON.parse(await readFile('docs/testing/finance-mock/completeness-20261107/layout/assignments.json', 'utf8'))
      for (const id of assignments.groups.filter(group => ['03', '04'].includes(group.id)).flatMap(group => group.ids)) {
        if (id === 'receipt_xero_sent') {
          await start('receipt_review'); await click('Mark ready', 'receipt_ready_linked')
          await click('Ask agent to prepare a Xero draft bill', 'agent_denied')
          await click('Choose agent access', 'agent_access')
          await page.getByRole('checkbox', { name: /Use connected accounting tools/ }).check()
          await click('Save access', 'preferences')
          if (width === 390) await button('Finance menu').click()
          await page.getByRole('navigation', { name: 'Finance', exact: true })
            .getByRole('link', { name: 'Receipts', exact: true }).click(); await wait('receipts')
          await page.getByRole('row').filter({ hasText: 'OfficeLab · OL-1082' }).getByRole('button').click()
          await wait('receipt_ready_linked')
          await click('Ask agent to prepare a Xero draft bill', 'agent_xero')
          await click('Record reviewed request', 'receipt_xero_sent')
        } else await start(id)
        const content = await screen(id).innerText()
        const geometry = await screen(id).evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth,
          controls: [...node.querySelectorAll('button,input,select')].map(control => ({
            tag: control.tagName, text: control.textContent, id: control.id })) }))
        assert.ok(geometry.scroll <= geometry.width + 1, `${id} width`)
        results.push({ id, width, content, geometry })
      }
      await start('duplicate_compare')
      await field('Keep one document').selectOption('Email copy')
      await click('Continue', 'duplicate_confirm'); await click('Change selection', 'duplicate_compare')
      await click('Continue', 'duplicate_confirm'); await click('Confirm duplicate', 'receipt_duplicate')
      assert.equal((await records()).receipts.duplicate.canonicalId, 'office-email')
      await click('Decision history', 'duplicate_history')
      await start('duplicate_compare'); await click('Keep both as separate purchases', 'duplicate_separate')
      await field('Reason').fill('Separate paper receipts')
      await page.keyboard.press('Escape'); await wait('duplicate_compare')
      assert.equal((await records()).receipts.duplicate.kind, 'pending')
      await click('Keep both as separate purchases', 'duplicate_separate'); await click('Keep separate', 'duplicate_history')
      assert.equal((await records()).receipts.duplicate.kind, 'separate')
      await start('receipt_lines', true); await click('Add line', 'receipt_line_new')
      await button('Assistant').click(); await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
      await page.evaluate(() => window.__fixtureHistoryBack()); await wait('receipt_line_new')
      const inventory = await page.evaluate(async () => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
        .execute({ limit: 100 }, { signal: new AbortController().signal }))
      const census = await page.evaluate(() => window.__financeControlInventory())
      const coverage = await assertAdvertisedCoverage(page, inventory, `receipt line ${width}`, census)
      results.push({ id: 'shared-help-webmcp', width, inventory, coverage })
    }
    assert.deepEqual(errors, [], 'runtime errors'); assert.deepEqual(requests, [], 'Finance API requests')
    results.push({ id: 'runtime-network', width, errors, requests })
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ baseRevision, revision: base ? baseRevision : revision,
    checkoutRevision: revision, tree, status,
    sourceMode: base ? 'all immutable Finance TS/TSX and locale modules via git show' : 'assigned checkout',
    host: process.env.COMPUTERNAME, immutableModules: Object.fromEntries(immutableModules),
    results, captures }, null, 2))
  console.log(`PASS receipt finishing: ${results.length} observations, ${captures.length} captures`
    + ` (${base ? 'base' : 'final'})`)
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), await currentPage.locator('body').innerText()).catch(() => undefined)
  }
  throw error
} finally { await browser.close(); await server.close() }
