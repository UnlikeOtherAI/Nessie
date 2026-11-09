import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../../navigation/lib/config.mjs'
import { startBusinessServer } from '../../implementation/business-server.mjs'

const base = process.env.FINANCE_FINISHING_BASE === '1'
const compactOnly = process.env.FINANCE_FINISHING_COMPACT === '1'
const output = resolve(process.env.FINANCE_EVIDENCE_DIR,
  `${base ? 'before' : 'after'}${compactOnly ? '-compact' : ''}`)
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const revision = git('rev-parse', 'HEAD')
const baseRevision = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const assignments = JSON.parse(await readFile(resolve(REPO_ROOT,
  'docs/testing/finance-mock/completeness-20261107/layout/assignments.json'), 'utf8'))
const ids = assignments.groups.find(group => group.id === '05').ids
const changed = new Set(['intake_accepted', 'intake_copied', 'intake_rejected', 'intake_rule', 'intake_rule_saved',
  'upload', 'upload_invalid', 'upload_progress', 'upload_partial', 'upload_interrupted', 'upload_valid_subset',
  'receipt_processing', 'processing_delayed'])
const productFiles = ['finance-task-routes.ts', 'intake-rules.ts', 'intake-projection.ts']
  .map(name => `admin/src/components/features/finance/${name}`)
const sourceHashes = Object.fromEntries(await Promise.all(productFiles.map(async path => [path,
  createHash('sha256').update(base ? execFileSync('git', ['show', `${baseRevision}:${path}`], { cwd: REPO_ROOT })
    : await readFile(resolve(REPO_ROOT, path))).digest('hex')])))
const outsideLoader = git('diff', baseRevision, '--name-only', '--', 'admin/src').split('\n')
  .filter(path => path && !productFiles.includes(path))
const uncovered = outsideLoader.filter(path => !path.startsWith('admin/src/components/features/finance/')
  && !/^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)
  && !['admin/src/pages/FinancePage.tsx', 'admin/src/navigation/finance-surfaces.ts'].includes(path))
assert.deepEqual(uncovered, [], 'Immutable base loader must cover every changed product file')
await mkdir(output, { recursive: true })
const captures = [], errors = [], requests = [], flows = [], inspections = []
// All changed product modules are in this immutable loader's Finance TS/locale scope.
// Unchanged fixture, primitives and inventory retain their actual required-base bytes.
const server = await startBusinessServer({ cacheName: `finishing-05-${base ? 'before' : 'after'}`,
  immutableRevision: base ? baseRevision : undefined })
let browser
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.language', 'en-GB')
      Object.defineProperty(navigator, 'clipboard', { configurable: true,
        value: { writeText: async () => { throw new DOMException('Fixture denial', 'NotAllowedError') } } })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(180000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]`).filter({ visible: true })
    const ready = async id => {
      await screen(id).waitFor()
      await screen(id).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await screen(id).getByText('Loading page', { exact: true }).waitFor({ state: 'hidden' })
      await page.locator('a[href="/finance/transactions"]').waitFor({ state: 'attached' })
      await page.evaluate(() => document.fonts.ready)
      await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode().catch(() => {}))))
      await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
    }
    const start = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}&assistant=1&theme=nessie`)
      await ready(id)
    }
    const click = name => page.getByRole('button', { name, exact: true }).click()
    const capture = async (name, id) => {
      await ready(id)
      const geometry = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        bodyOverflow: [...document.querySelectorAll('.admin-page-body,[data-finance-task]')]
          .filter(node => !node.closest('[inert],[hidden]')).some(node => node.scrollWidth > node.clientWidth + 1),
        duplicateIds: [...document.querySelectorAll('[id]')].map(node => node.id)
          .filter((id, index, all) => all.indexOf(id) !== index),
      }))
      assert.equal(geometry.overflow, false, name)
      assert.equal(geometry.bodyOverflow, false, name)
      assert.deepEqual(geometry.duplicateIds, [], name)
      if (!base && ['intake_accepted', 'intake_copied', 'intake_rejected', 'intake_rule', 'intake_rule_saved',
        'upload_invalid'].includes(id)) {
        assert.equal(await page.getByRole('dialog').count(), 1, name)
        assert.equal(await page.locator('[data-finance-background]').getAttribute('inert'), '', name)
      }
      const parts = []
      const scroll = page.getByRole('dialog').count().then(async count => count
        ? page.getByRole('dialog').locator('.overflow-y-auto').first() : page.locator('.admin-page-body').first())
      const scroller = await scroll
      const metric = await scroller.count() ? await scroller.evaluate(node => ({ height: node.clientHeight,
        max: node.scrollHeight - node.clientHeight })) : { height: 900, max: 0 }
      for (let top = 0, segment = 0; ; segment++) {
        if (await scroller.count()) await scroller.evaluate((node, value) => { node.scrollTop = value }, top)
        const path = `${name}-${width}-${segment}.png`
        await page.screenshot({ path: resolve(output, path), animations: 'disabled' }); parts.push(path)
        if (top >= metric.max) break
        top = Math.min(metric.max, top + Math.max(1, metric.height - 60))
      }
      if (await scroller.count()) await scroller.evaluate(node => { node.scrollTop = 0 })
      captures.push({ name, id, width, parts, ...geometry,
        controls: await page.getByRole('button').allTextContents(), text: await screen(id).innerText() })
      process.stdout.write(`Captured ${name} at ${width}: ${parts.length} segment(s)\n`)
    }
    if (compactOnly) {
      await start('intake'); await click('Add forwarding rule'); await ready('intake_rule')
      await click('Review and save rule')
      await page.setViewportSize({ width, height: 520 })
      await capture('rule-invalid-short', 'intake_rule')
      if (!base) {
        const submit = await page.getByRole('button', { name: 'Review and save rule', exact: true }).boundingBox()
        assert.ok(submit && submit.y >= 0 && submit.y + submit.height <= 520)
        await page.keyboard.press('Escape'); await ready('intake')
        await click('Add forwarding rule'); await ready('intake_rule'); await click('Cancel'); await ready('intake')
      }
      flows.push({ width, flow: '520px available height: invalid dialog scroll and reachable footer', base })
      await page.setViewportSize({ width, height: 900 })
      await start('receipts'); await click('Add receipts'); await ready('upload')
      await page.locator('input[type=file]').setInputFiles([
        { name: 'Cancel-retained.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') },
        { name: 'Rejected.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') },
      ])
      await page.getByText('Checking selected files…', { exact: true }).waitFor({ state: 'hidden' })
      await click('Keep selected files'); await ready('upload_invalid')
      await click('Cancel'); await ready('receipts'); await click('Add receipts'); await ready('upload')
      await capture('validation-cancel-reopen', 'upload')
      flows.push({ width, flow: 'validation Cancel -> Receipts -> Add receipts', base,
        retainedChoiceAfterCancel: (await screen('upload').innerText()).includes('Cancel-retained.pdf') })
      await context.close(); continue
    }
    for (const id of ids) {
      await start(id)
      inspections.push({ id, width, text: await screen(id).innerText(),
        buttons: await page.getByRole('button').allTextContents() })
      if (changed.has(id)) await capture(id, id)
    }
    const menu = async name => {
      if (width === 390) await click('Finance menu')
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
    }
    await start('receipts'); await menu('Preferences'); await ready('preferences')
    await page.getByRole('button').filter({ hasText: 'Receipt intake' }).click(); await ready('intake')
    await click('Copy address'); await ready('intake_copied'); await capture('copy-fallback', 'intake_copied')
    const address = screen('intake_copied').getByLabel('Receipt address', { exact: true })
    assert.equal(await address.getAttribute('readonly'), '')
    assert.equal(await address.evaluate(input => input.selectionEnd - input.selectionStart), (await address
      .inputValue()).length)
    await click('Back to intake'); await ready('intake')
    await click('Add forwarding rule'); await ready('intake_rule')
    if (!base) {
      assert.equal(await page.getByRole('dialog').count(), 1)
      assert.equal(await page.locator('[data-finance-background="intake"]').getAttribute('inert'), '')
      await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
      const observed = await page.evaluate(() => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
        .execute({}, { signal: new AbortController().signal }))
      assert.equal(observed.status, 'observed')
      assert.ok(observed.value.controls.some(control => control.name === 'Sender'))
      assert.ok(!observed.value.controls.some(control => control.name === 'Receipt address'))
    }
    await click('Review and save rule'); await capture('rule-invalid', 'intake_rule')
    await page.getByLabel('Sender', { exact: true }).fill('orders@local.example')
    await page.getByLabel('Subject contains', { exact: true }).fill('November invoice')
    await page.getByLabel('Include PDF and image attachments only', { exact: true }).uncheck()
    await capture('rule-draft', 'intake_rule')
    await click('Review and save rule'); await capture('rule-saved', 'intake_rule_saved')
    await click('Back to intake'); await ready('intake')
    await page.getByRole('button').filter({ hasText: 'orders@local.example' }).click(); await ready('intake_rule')
    assert.equal(await page.getByLabel('Sender', { exact: true }).inputValue(), 'orders@local.example')
    if (!base) {
      await page.getByLabel('Sender', { exact: true }).fill('discard@local.example')
      await page.keyboard.press('Escape'); await ready('intake')
      await page.getByRole('button').filter({ hasText: 'orders@local.example' }).click(); await ready('intake_rule')
      assert.equal(await page.getByLabel('Sender', { exact: true }).inputValue(), 'orders@local.example')
      await click('Cancel'); await ready('intake')
      await click('Add forwarding rule'); await ready('intake_rule')
      await page.evaluate(() => window.__fixtureHistoryBack()); await ready('intake')
      await click('OfficeLab attachment activity'); await ready('intake_accepted')
      await click('Back to intake'); await ready('intake')
      await click('Locked attachment activity'); await ready('intake_rejected')
      await click('Back to intake'); await ready('intake')
    }
    flows.push({ width, flow: 'copy denial, rule invalid/save/reopen/cancel', base })
    await start('receipts')
    await click('Add receipts'); await ready('upload')
    await click('Keep selected files'); await capture('upload-empty-error', 'upload')
    const valid = { name: 'A very long receipt filename for local retained bytes November 2026.pdf',
      mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') }
    const invalid = { name: 'Unsupported-note.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }
    const select = async files => {
      await page.locator('input[type=file]').setInputFiles(files)
      await page.getByText('Checking selected files…', { exact: true }).waitFor({ state: 'hidden' })
    }
    await select([valid]); await capture('upload-one-selected', 'upload')
    await select([valid, invalid]); await capture('upload-mixed-selected', 'upload')
    await click('Keep selected files'); await capture('upload-rejected-selection', 'upload_invalid')
    await click('Choose files again'); await ready('upload')
    await capture('upload-reopen-selection', 'upload')
    await click('Keep selected files'); await ready('upload_invalid')
    await click('Keep accepted files'); await capture('retained-subset', 'upload_valid_subset')
    await click('Continue later'); await capture('retained-paused', 'upload_interrupted')
    await click('Continue with retained files'); await capture('retained-resumed', 'upload_partial')
    await page.getByRole('button').filter({ hasText: valid.name }).click(); await capture('picked-processing', 'receipt_processing')
    await click('Check later'); await capture('picked-delayed', 'processing_delayed')
    flows.push({ width, flow: 'empty/one/mixed picker, subset, pause/resume, picked processing', base })
    await context.close()
  }
  assert.deepEqual(errors, []); assert.deepEqual(requests, [])
} finally {
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ base, compactOnly, revision: base ? baseRevision : revision,
    tree: git('rev-parse', `${base ? baseRevision : 'HEAD'}^{tree}`), sourceHashes,
    diff: git('diff', '--stat'), captures, inspections, flows, errors, requests }, null, 2))
  await browser?.close(); await server.close()
}
