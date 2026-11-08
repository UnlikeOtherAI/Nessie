import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from '../implementation/business-server.mjs'

const baseRevision = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const base = process.env.FINANCE_SCAN_BASE === '1'
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
if (!base) assert.equal(git('status', '--porcelain'), '', 'Final browser evidence requires a clean committed checkout')
const output = resolve(process.env.FINANCE_EVIDENCE_DIR
  ?? 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/06-scan-recovery',
base ? 'before' : 'after')
await mkdir(output, { recursive: true })
const assigned = JSON.parse(await readFile(resolve(REPO_ROOT,
  'docs/testing/finance-mock/completeness-20261107/layout/assignments.json'))).groups.find(group => group.id === '06').ids
const immutableLoads = new Map()
const server = await startBusinessServer({ cacheName: `scan-recovery-${base ? 'before' : 'after'}`,
  plugins: base ? [{ name: 'complete-immutable-scan-recovery-base', enforce: 'pre', load(id) {
    const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
    if (path.startsWith('admin/src/components/features/finance/') && /\.tsx?$/.test(path)
      || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)) {
      const source = execFileSync('git', ['show', `${baseRevision}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
      immutableLoads.set(path, createHash('sha256').update(source).digest('hex'))
      return source
    }
  } }] : [], immutableRevision: base ? baseRevision : undefined })
let browser, active
const captures = [], inspection = [], errors = [], requests = [], flows = [], baselineFailures = []
let passed = false
// Ordinary journeys below cover all other changed pages in their meaningful states.
const changed = new Set(['damaged_saved'])
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  console.log(`Healthy Vite fixture at ${ADMIN_URL}; base=${base}`)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await context.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
    const page = active = await context.newPage()
    page.setDefaultTimeout(15000); page.setDefaultNavigationTimeout(180000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const visibleScreen = () => page.locator('[data-finance-screen]:not([inert] *)').filter({ visible: true }).last()
    const loaded = () => page.waitForFunction(() => ![...document.querySelectorAll('[data-finance-screen] [role=status]')]
      .some(node => node.textContent === 'Loading page…'))
    const wait = async id => {
      await page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true }).waitFor()
      await loaded()
      await page.evaluate(() => document.fonts.ready)
    }
    const start = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?assistant=1&screen=${id}`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-finance-screen]').last().waitFor()
      await loaded()
      await page.locator('nav[aria-label="Finance"]').waitFor({ state: 'attached' })
      await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
      await page.evaluate(() => window.__financeNativeTools.get('nessie_site_agent.help_hide')
        ?.execute({}, { signal: new AbortController().signal }))
      await page.locator('[data-finance-screen] img').evaluateAll(images =>
        Promise.all(images.map(image => image.decode().catch(() => undefined))))
    }
    const click = name => page.getByRole('button', { name, exact: true }).click()
    const capture = async name => {
      const root = visibleScreen()
      const geometry = await root.evaluate(element => ({
        screen: element.dataset.financeScreen, height: innerHeight,
        bodyOverflow: [...element.querySelectorAll('.admin-page-body')].some(body => body.scrollWidth > body.clientWidth + 1),
        documentOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      }))
      assert.equal(geometry.documentOverflow, false, name)
      assert.equal(geometry.bodyOverflow, false, name)
      const scroller = await page.getByRole('dialog').isVisible().catch(() => false)
        ? page.getByRole('dialog').locator('.min-h-0.overflow-y-auto').first() : root.locator('.admin-page-body')
      const segments = []
      const scroll = await scroller.count() ? await scroller.evaluate(element => ({ height: element.clientHeight,
        maximum: element.scrollHeight - element.clientHeight, top: element.scrollTop })) : undefined
      const stops = scroll ? [...new Set([0, ...Array.from({ length: Math.ceil(scroll.maximum / Math.max(1, scroll
        .height - 80)) },
        (_, index) => Math.min(scroll.maximum, (index + 1) * Math.max(1, scroll.height - 80)))])] : [0]
      for (const [index, top] of stops.entries()) {
        if (scroll) await scroller.evaluate((element, top) => { element.scrollTop = top }, top)
        const file = `${name}-${width}-${index}.png`
        await page.screenshot({ path: resolve(output, file), animations: 'disabled' })
        segments.push(file)
      }
      if (scroll) await scroller.evaluate((element, top) => { element.scrollTop = top }, scroll.top)
      captures.push({ name, width, ...geometry, segments })
      console.log(`Captured ${name} ${width}: ${segments.length} segment(s)`)
    }
    // Current compositions for every assigned address; unchanged pages produce no screenshots.
    for (const id of assigned) {
      await start(id)
      const current = await visibleScreen().getAttribute('data-finance-screen')
      inspection.push({ requested: id, rendered: current, width, text: await visibleScreen().innerText(),
        controls: await page.getByRole('button').allTextContents() })
      if (changed.has(id) && current === id) await capture(id)
    }
    const menu = async name => {
      if (width === 390) await click('Finance menu')
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
    }
    const openReceipt = async reference => {
      await page.getByLabel('Search receipts', { exact: true }).fill(reference)
      await page.getByRole('row').filter({ hasText: reference }).getByRole('button').first().click()
    }
    const replacement = { name: 'Recovery-original-with-a-long-filename-for-the-retained-source-history-and-manual-review.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4XQAAAAASUVORK5CYII=', 'base64') }
    const file = async chosen => {
      await page.locator('input[type=file]:visible').setInputFiles(chosen)
      await page.getByText('Checking selected files…', { exact: true }).waitFor({ state: 'hidden' })
    }
    await start('receipts'); await openReceipt('PD-493'); await wait('receipt_failed')
    await click('Retry processing'); await wait('damaged_processing'); await capture('damaged-retry')
    await click('Check processing outcome'); await wait('damaged_review'); await capture('damaged-review-outcome')
    for (const [id, reference, entry, ready, confirm] of [
      ['damaged_manual', 'PD-493', 'receipt_failed', 'damaged_ready', 'Mark ready'],
      ['locked_manual', 'RR-023', 'locked_manual', 'locked_manual_ready', 'Confirm paper invoice and mark ready'],
    ]) {
      await start('receipts'); await openReceipt(reference); await wait(entry)
      if (entry === 'receipt_failed') await click('Enter details manually')
      await wait(id)
      const supplier = page.getByLabel('Supplier', { exact: true })
      const original = await supplier.inputValue()
      await supplier.fill(''); await click('Save for review'); await capture(`${id}-validation`)
      assert.equal(await supplier.getAttribute('aria-invalid'), 'true')
      await supplier.fill(`${original} reviewed`)
      await page.getByLabel('Reference', { exact: true }).fill(reference)
      await page.getByLabel('Net amount · GBP', { exact: true }).fill(id === 'damaged_manual' ? '50.00' : '125.00')
      await page.getByLabel(id === 'damaged_manual' ? 'Tax amount · GBP' : 'VAT · GBP', { exact: true }).fill(
        id === 'damaged_manual' ? '10.00' : '25.00')
      await page.getByLabel(id === 'damaged_manual' ? 'Total amount · GBP' : 'Total · GBP', { exact: true }).fill(
        id === 'damaged_manual' ? '60.00' : '150.00')
      if (id === 'damaged_manual') {
        await page.getByLabel('Document date', { exact: true }).fill('2026-10-30')
        await page.getByLabel('Category', { exact: true }).selectOption('Office supplies')
      } else await page.getByLabel('Due date', { exact: true }).fill('2026-11-21')
      await capture(`${id}-corrected`)
      await click('Save for review'); await wait('receipt_saved'); await click('Continue reviewing')
      await menu('Receipts'); await wait('receipts'); await openReceipt(reference)
      await wait(id === 'damaged_manual' ? 'damaged_review' : 'locked_manual_review')
      await capture(`${id}-review`)
      await click(confirm); await wait(ready); await capture(`${id}-ready`)
      await menu('Receipts'); await wait('receipts'); await openReceipt(reference); await wait(ready)
      assert.equal(await page.getByRole('button', { name: confirm, exact: true }).count(), 0)
      flows.push({ width, task: id, checks: ['ordinary entry', 'invalid supplier', 'associated field error',
        'correct', 'save', 'continue', 'list reopen', 'ready', 'ready reopen without repeated confirmation'] })
    }
    await start('locked_processing'); await click('Review extracted document'); await wait('locked_review')
    await capture('locked-extracted-review')
    await page.getByLabel('Net amount · GBP', { exact: true }).fill('invalid')
    await click('Mark ready'); await capture('locked-extracted-validation')
    await page.getByLabel('Net amount · GBP', { exact: true }).fill('150.00')
    await page.getByLabel('Supplier', { exact: true }).fill('Riverside Repairs reviewed')
    await page.getByLabel('Reference', { exact: true }).fill('RR-023')
    await page.getByLabel('Tax amount · GBP', { exact: true }).fill('30.00')
    await page.getByLabel('Total amount · GBP', { exact: true }).fill('180.00')
    await page.getByLabel('Due date', { exact: true }).fill('2026-11-21')
    await click('Mark ready'); await wait('locked_ready'); await capture('locked-extracted-ready')
    flows.push({ width, task: 'locked_review', entry: 'retained authored locked_processing outcome',
      checks: ['outcome', 'invalid money', 'correct', 'ready'] })
    for (const [reference, home, replaceLabel, task] of [
      ['PD-493', 'receipt_failed', 'Replace original', 'damaged_replace'],
      ['RR-023', 'locked_manual', 'Upload unlocked original', 'locked_replace'],
    ]) {
      await start('receipts'); await openReceipt(reference); await wait(home)
      const replace = page.getByRole('button', { name: replaceLabel, exact: true })
      if (!await replace.count()) throw new Error(`Missing ordinary recovery doorway: ${replaceLabel}`)
      await replace.click(); await wait(task)
      if (!base) {
        assert.equal(await page.locator('[data-finance-background][inert]').count(), 1)
        const ids = await page.locator('[id]').evaluateAll(nodes => nodes.map(node => node.id))
        assert.equal(new Set(ids).size, ids.length, 'dialog/background field IDs are unique')
      }
      await click('Replace original'); await capture(`${task}-empty`)
      await file({ ...replacement, name: 'bad.txt', mimeType: 'text/plain', buffer: Buffer.from('invalid') })
      await click('Replace original'); await capture(`${task}-invalid`)
      await file(replacement); await capture(`${task}-selected`)
      await page.setViewportSize({ width, height: 480 }); await capture(`${task}-short`)
      assert.ok(await page.getByRole('button', { name: 'Replace original', exact: true }).isVisible())
      await page.setViewportSize({ width, height: 900 })
      await click(base ? 'Cancel' : 'Close')
      if (base) {
        // At the required base, rejected submits overwrite sourceTask.returnRoute with the task itself.
        // Record that result, then use the real owning doorway for the remaining replacement checks.
        baselineFailures.push({ width, task, action: 'Cancel after invalid submit',
          rendered: await visibleScreen().getAttribute('data-finance-screen') })
        await start('receipts'); await openReceipt(reference)
      }
      await wait(home)
      await replace.click(); await wait(task)
      assert.equal(await page.getByText(replacement.name, { exact: false }).count(), 0)
      await file(replacement); await click('Replace original'); await wait('receipt_processing')
      await menu('Receipts'); await wait('receipts'); await openReceipt(reference)
      await wait(task === 'damaged_replace' ? 'damaged_processing' : 'locked_processing')
      await capture(`${task}-processing`)
      if (task === 'damaged_replace' || !base) await click('Enter details manually')
      else await click('Review extracted document')
      flows.push({ width, task, result: await visibleScreen().getAttribute('data-finance-screen'),
        checks: ['ordinary entry', 'empty', 'invalid type', 'select', 'cancel', 'reopen', 'replace', 'check outcome'] })
    }
    await start('accounts')
    await page.getByRole('button', { name: /Main account/ }).first().click(); await wait('account')
    await click('Reconcile account'); await wait('reconcile')
    await click('Start matching'); await wait('reconcile_match')
    await click('Investigate difference'); await wait('reconcile_difference')
    await click('Match this refund'); await wait('reconcile_ready')
    await click('Finish reconciliation'); await wait('statement')
    await click('Correct a reconciled entry'); await wait('locked_transaction')
    await capture('locked-entry-choice'); await click('Keep unchanged'); await wait('statement')
    await click('Correct a reconciled entry'); await wait('locked_transaction')
    await page.keyboard.press('Escape')
    if (base) await click('Keep unchanged')
    await wait('statement')
    flows.push({ width, task: 'locked_transaction', checks: ['statement doorway', 'keep unchanged', 'reopen', 'Escape'] })
    await start('scan_denied'); await capture('camera-unavailable')
    await click('Back'); await wait('scan')
    await start('scan_denied'); await click('Continue'); await wait('upload')
    flows.push({ width, task: 'scan_denied', entry: 'retained direct recovery address; no simulated camera error selector',
      checks: ['Back', 'reopen', 'choose photo recovery'] })
    await start('scan'); await click('Capture'); await wait('scan_check')
    await click('Add another page'); await wait('scan_pages'); await capture('capture-pages')
    await click('Retake page 2'); await wait('scan_retake'); await capture('capture-retake')
    if (!base) {
      const inventory = await page.evaluate(() => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
        .execute({ limit: 100 }, { signal: new AbortController().signal }))
      assert.equal(inventory.status, 'observed')
      assert.ok(inventory.value.controls.some(control => control.name === 'Capture replacement'))
      assert.ok(!inventory.value.controls.some(control => control.name === 'Move page 2 before page 1'))
      flows.push({ width, task: 'shared WebMCP', checks: ['task action advertised', 'inert background omitted'] })
    }
    await page.keyboard.press('Escape')
    if (base) await click('Back')
    await wait('scan_pages'); await click('Retake page 2'); await wait('scan_retake')
    await click('Capture replacement'); await wait('scan_pages')
    await click('Remove page 2'); await wait('scan_one_page'); await capture('capture-one-page')
    await click('Add another page'); await wait('scan_pages')
    await click('Move page 2 before page 1'); await wait('scan_reordered'); await capture('capture-order')
    await click('Restore receipt front first'); await wait('scan_pages')
    await click('Move page 2 before page 1'); await click('Use this order'); await wait('receipt_processing')
    await click(base ? 'Check processing outcome' : 'Check outcome'); await wait('receipt_review')
    await click('Open original'); await wait('receipt_source')
    await page.getByText('The original file is not available', { exact: false }).count()
    await click('Next page'); await wait('receipt_source_2')
    assert.equal(await page.getByRole('button', { name: 'Download original', exact: true }).count(), 1)
    flows.push({ width, task: 'capture', checks: ['capture', 'retake cancel', 'retake', 'remove', 'restore', 'reorder',
      'accept', 'check outcome', 'unavailable item-detail bytes', 'retained front bytes'] })
    await context.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  passed = true
} catch (error) {
  if (active && !active.isClosed()) {
    await active.screenshot({ path: resolve(output, 'failure.png'), animations: 'disabled' }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await active.locator('body').innerText()}`)
  }
  throw error
} finally {
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ base, baseRevision,
    revision: base ? baseRevision : git('rev-parse', 'HEAD'),
    tree: git('rev-parse', `${base ? baseRevision : 'HEAD'}^{tree}`),
    dirty: git('status', '--short'), immutableLoads: Object.fromEntries(immutableLoads),
    captures, inspection, flows, baselineFailures, errors, requests, passed }, null, 2))
  await browser?.close(); await server.close()
}
