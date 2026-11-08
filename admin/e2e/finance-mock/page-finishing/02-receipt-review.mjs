import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from '../implementation/business-server.mjs'

const requiredBase = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const base = process.env.FINANCE_RECEIPT_BASE === '1'
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const assignments = JSON.parse(await readFile(resolve(REPO_ROOT,
  'docs/testing/finance-mock/completeness-20261107/layout/assignments.json'), 'utf8'))
const assigned = assignments.groups.find(group => group.id === '02').ids
const changed = new Set(['receipt_empty', 'receipt_review', 'review_queue', 'receipt_edit_ready', 'unsaved_receipt'])
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = base ? requiredBase : git('rev-parse', 'HEAD')
await mkdir(output, { recursive: true })
const loadedBaseSources = new Map()
const server = await startBusinessServer({ immutableRevision: base ? requiredBase : undefined,
  plugins: base ? [{ name: 'receipt-complete-required-base', enforce: 'pre', load(id) {
    const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
    if (!path.startsWith('admin/src/') || !/\.(tsx?|json|css)$/.test(path)) return
    const source = execFileSync('git', ['show', `${requiredBase}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    loadedBaseSources.set(path, createHash('sha256').update(source).digest('hex'))
    return source
  } }] : [],
  cacheName: `page-finishing-02-${base ? 'base' : 'final'}` })
let browser, currentPage
const pages = [], captures = [], flows = [], errors = [], consoleErrors = [], requests = []
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    currentPage = page
    page.setDefaultTimeout(20000)
    page.setDefaultNavigationTimeout(180000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('request', request => {
      if (request.url().includes('/api/') || ['fetch', 'xhr'].includes(request.resourceType())) requests.push(request.url())
    })
    const active = id => page.locator(`[data-finance-screen="${id}"]`).filter({ visible: true }).last()
    const settle = async () => page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].filter(image => image.getClientRects().length).map(image => image
        .decode()))
      await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
      await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming()
        .iterations !== Infinity)
        .map(animation => animation.finished.catch(() => undefined)))
    })
    const at = async id => {
      await active(id).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'hidden' })
      const hideHelp = page.getByRole('button', { name: 'Hide help', exact: true })
      if (await hideHelp.isVisible()) await hideHelp.click()
      await settle()
    }
    const start = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`, { waitUntil: 'domcontentloaded' })
      await at(id)
    }
    const click = name => page.getByRole('button', { name, exact: true }).click()
    const tab = async name => {
      const target = page.getByRole('tab', { name, exact: true })
      if (await target.isVisible()) await target.click()
      else {
        await page.locator(`button.tabbar-trigger[aria-label*="${name}"]`).click()
        await page.getByRole('option', { name, exact: true }).click()
      }
    }
    const inspect = async id => {
      const surface = await page.getByRole('dialog').count() ? page.getByRole('dialog').last() : active(id)
      const geometry = await surface.evaluate(node => {
        const controls = [...node.querySelectorAll('button, input, select, textarea')]
          .filter(element => element.getClientRects().length)
        const bounds = node.getBoundingClientRect()
        return { width: bounds.width, horizontalOverflow: node.scrollWidth > node.clientWidth + 1,
          clippedControls: controls.filter(element => {
            const box = element.getBoundingClientRect()
            return box.left < bounds.left - 1 || box.right > bounds.right + 1
          }).map(element => element.textContent || element.getAttribute('aria-label') || element.id),
          fields: controls.filter(element => element.id).map(element => ({ id: element.id,
            invalid: element.getAttribute('aria-invalid'), description: element.getAttribute('aria-describedby') })),
        }
      })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, id)
      assert.deepEqual(geometry.clippedControls, [], `${id} controls fit`)
      assert.equal(geometry.horizontalOverflow, false, id)
      return { id, width, pathname: await page.locator('main[data-pathname]').getAttribute('data-pathname'),
        dialogs: await page.getByRole('dialog').count(), geometry, text: await surface.innerText() }
    }
    const capture = async (id, state = id) => {
      await settle()
      const body = active(id).locator('.admin-page-body')
      const scroll = await body.count() ? body : page.getByRole('dialog').last().locator('.overflow-y-auto').first()
      const dimensions = await scroll.evaluate(node => ({ height: node.clientHeight, total: node.scrollHeight }))
      const segments = []
      for (let offset = 0; offset < dimensions.total; offset += Math.max(1, dimensions.height - 60)) {
        const position = await scroll.evaluate((node, top) => { node.scrollTop = top; return node.scrollTop }, offset)
        const filename = `${state}-${width}-${segments.length}.png`
        await page.screenshot({ path: resolve(output, filename), animations: 'disabled' })
        segments.push({ filename, scrollTop: position })
        if (position + dimensions.height >= dimensions.total - 1) break
      }
      await scroll.evaluate(node => { node.scrollTop = 0 })
      captures.push({ id, state, width, height: 900, theme: 'nessie', dimensions, segments })
    }
    for (const id of assigned) {
      if (['receipt_ready_linked', 'receipt_saved', 'receipt_deleted'].includes(id)) {
        await start('receipt_review')
        await click(id === 'receipt_saved' ? 'Save changes' : 'Mark ready')
        await at(id === 'receipt_saved' ? id : 'receipt_ready_linked')
        if (id === 'receipt_deleted') {
          await click('Edit receipt')
          await at('linked_receipt_edit')
          await click('Delete receipt')
          await at('receipt_delete')
          await click('Delete receipt')
          await at(id)
        }
      } else if (id === 'receipt_ready_unlinked') {
        await start('receipts')
        await click('Add receipt manually')
        await at('receipt_manual')
        for (const [label, value] of [['Supplier', 'OfficeLab'], ['Reference', 'OL-1082'],
          ['Document date', '2026-11-02'], ['Net amount', '100.00'], ['Tax amount', '20.00'], ['Total amount', '120.00']]) {
          await page.getByLabel(label, { exact: true }).fill(value)
        }
        await page.getByLabel('Category', { exact: true }).selectOption('Office supplies')
        await click('Save for review')
        await at('receipt_saved')
        await click('Continue reviewing')
        await at('receipt_review')
        await click('Mark ready')
        await at(id)
      } else if (id === 'bulk_result') {
        await start('receipts')
        await page.getByRole('checkbox', { name: /^Select .*OfficeLab/ }).first().check()
        await click('Select receipts')
        await at('receipt_bulk')
        await click('Change category')
        await at('bulk_category')
        await click('Apply category')
        await at(id)
      } else if (id === 'receipt_filtered') {
        await start('receipts')
        await click('Filters')
        await at('receipt_filters')
        await click('Apply filters')
        await at(id)
      } else await start(id)
      pages.push(await inspect(id))
      if (changed.has(id)) await capture(id)
    }
    // Reach the changed queue and comparison through their ordinary list entry points.
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Receipts', exact: true }).click()
    await at('receipts')
    await tab('Needs review')
    await at('review_queue')
    if (!base) {
      for (const name of ['Review OfficeLab', 'Review Eurotrain']) {
        assert.equal(await page.getByRole('row').filter({ has: page.getByRole('button', { name, exact: true }) }).count(), 1)
      }
    }
    await click('Review OfficeLab')
    await at('receipt_review')
    await page.getByLabel('Tax amount', { exact: true }).fill('25.00')
    await click('Mark ready')
    await at('receipt_review')
    assert.equal(await page.getByLabel('Total amount', { exact: true }).getAttribute('aria-invalid'), 'true')
    await capture('receipt_review', 'receipt_review-invalid')
    await page.getByLabel('Tax amount', { exact: true }).fill('20.00')
    await page.getByLabel('Tags', { exact: true }).fill('Studio, November, Checked')
    await click('Leave without saving')
    await page.getByRole('dialog', { name: 'Save this receipt before leaving?', exact: true }).waitFor()
    await click('Keep editing')
    await at('receipt_review')
    assert.equal(await page.getByLabel('Tax amount', { exact: true }).inputValue(), '20.00')
    await click('Open original')
    await at('receipt_source')
    await click('Return to details')
    await at('receipt_review')
    await click('Save changes')
    await at('receipt_saved')
    await click('Continue reviewing')
    await at('receipt_review')
    flows.push({ width, name: 'queue / invalid amount / keep editing / original / save / reopen', passed: true })
    await click('Mark ready')
    await at('receipt_ready_linked')
    await click('Edit receipt')
    await at('linked_receipt_edit')
    await capture('linked_receipt_edit', 'receipt_edit_ready-linked')
    if (!base) assert.ok((await page.getByRole('button', { name: 'Delete receipt', exact: true })
      .getAttribute('class')).includes('admin-button-danger'))
    await click('Cancel')
    await at('receipt_ready_linked')
    await click('Edit receipt')
    await at('linked_receipt_edit')
    await click('Delete receipt')
    await at('receipt_delete')
    await click('Keep receipt')
    await at('linked_receipt_edit')
    await click('Delete receipt')
    await at('receipt_delete')
    await page.keyboard.press('Escape')
    await at('linked_receipt_edit')
    await click('Delete receipt')
    await at('receipt_delete')
    await click('Delete receipt')
    await at('receipt_deleted')
    await click('Back to receipts')
    await at('receipts')
    flows.push({ width, name: 'linked edit Cancel / delete Keep / Escape / reopen / confirm / result', passed: true })
    await start('receipt_empty')
    if (!base) assert.equal(await active('receipt_empty').locator('.admin-empty-state button').count(), 2)
    await click('Add receipt')
    await at('upload')
    await page.getByRole('button', { name: /^Back from / }).click()
    await at('receipts')
    await start('receipt_empty')
    await click('Set up email intake')
    await at('intake')
    flows.push({ width, name: 'empty receipt upload and email doorways', passed: true })
    await context.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(consoleErrors, [])
  assert.deepEqual(requests, [])
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ revision, tree: git('rev-parse', `${revision}^{tree}`),
    checkoutRevision: git('rev-parse', 'HEAD'), status: git('status', '--porcelain'), base,
    sourceMode: base ? 'immutable complete admin/src loading from required base'
      : 'assigned clean worktree', host: process.env.COMPUTERNAME, browser: browser.version(), headless: true,
    loadedBaseSources: Object.fromEntries(loadedBaseSources), pages, captures, flows, errors, consoleErrors,
      requests }, null, 2))
  console.log(`PASS ${pages.length} assigned layouts; ${flows.length} ordinary flows; ${captures.length} captured states`)
} catch (error) {
  await writeFile(resolve(output, 'failure.json'), JSON.stringify({ error: String(error), errors, consoleErrors, requests, pages, captures, flows }, null, 2))
  await currentPage?.screenshot({ path: resolve(output, 'failure.png'), timeout: 5000 }).catch(() => undefined)
  if (currentPage) await writeFile(resolve(output, 'failure.txt'), await currentPage.locator('body').innerText().catch(() => ''))
  throw error
} finally {
  await browser?.close()
  await server.close()
}
