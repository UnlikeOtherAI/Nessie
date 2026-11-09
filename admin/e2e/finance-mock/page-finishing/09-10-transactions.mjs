import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from '../implementation/business-server.mjs'

export const BASE = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const base = process.env.FINANCE_TRANSACTIONS_BASE === '1'
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const assignment = JSON.parse(await readFile(new URL('../../../../docs/testing/finance-mock/'
  + 'completeness-20261107/layout/assignments.json', import.meta.url), 'utf8'))
const ids = assignment.groups.filter(group => ['09', '10'].includes(group.id)).flatMap(group => group.ids)
const changed = new Set(['transaction_location', 'transaction_edit', 'transaction_new', 'transaction_calendar',
  'transactions_tag_travel', 'travel_train', 'travel_bus', 'travel_taxi',
  'transactions_page_2', 'refund', 'calendar_refund', 'transactions'])
const receipts = [], flows = [], errors = [], apiRequests = [], consoleErrors = []
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ cacheName: `transactions-finish-${base ? 'base' : 'final'}`,
  immutableRevision: base ? BASE : undefined })
let browser, page
let passed = false
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  console.log(`Finance ${base ? 'base' : 'final'} HTTP and Vite client verified at ${ADMIN_URL}`)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const createCasePage = async () => {
      if (page && !page.isClosed()) await page.close()
      page = await context.newPage()
      page.on('dialog', dialog => { void (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()) })
      page.setDefaultTimeout(20000)
      page.setDefaultNavigationTimeout(180000)
      page.on('pageerror', error => errors.push(String(error)))
      page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
      page.on('request', request => { if (request.url().includes('/api/')) apiRequests.push(request.url()) })
    }
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true }).last()
    const wait = async id => {
      await screen(id).waitFor()
      await screen(id).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await page.evaluate(() => document.fonts.ready)
      if (width === 1280) await page.locator('nav[aria-label="Finance"] a').first().waitFor({ state: 'attached' })
      await page.evaluate(() => Promise.all([...document.images].map(image => image.decode().catch(() => {}))))
      await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
    }
    const start = async (id, expected = id, assistant = false) => {
      await createCasePage()
      const entry = id ? `screen=${id}` : 'entry=menu'
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?${entry}${assistant ? '&assistant=1' : ''}`,
        { waitUntil: 'domcontentloaded' })
      if (expected) await wait(expected)
      else {
        await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
        await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
      }
    }
    const capture = async name => {
      const active = page.locator('[data-finance-screen]:not([inert] *)').filter({ visible: true }).last()
      const scroller = active.locator('xpath=ancestor-or-self::*[contains(@class,"admin-page-body")]').first()
      const body = await scroller.count() ? scroller : page.locator('.admin-page-body').filter({ visible: true }).last()
      const dialog = page.getByRole('dialog').last()
      const scroll = await dialog.count() ? dialog.locator('.overflow-y-auto').first() : body
      const files = []
      let maximum = 0, height = 900
      if (await scroll.count()) {
        const size = await scroll.evaluate(node => ({
          maximum: node.scrollHeight - node.clientHeight, height: node.clientHeight,
        }))
        maximum = size.maximum
        height = size.height
      }
      for (let top = 0, segment = 0; ; segment++) {
        if (await scroll.count()) await scroll.evaluate((node, value) => { node.scrollTop = value }, top)
        const path = resolve(output, `${name}-${width}-${segment}.png`)
        await page.screenshot({ path, animations: 'disabled' })
        files.push(path)
        if (top >= maximum - 1) break
        top = Math.min(maximum, top + Math.max(150, height - 100))
      }
      if (await scroll.count()) await scroll.evaluate(node => { node.scrollTop = 0 })
      return files
    }
    const inspect = async (id, images = [], requested = id) => {
      const active = screen(id)
      const observations = await active.evaluate(root => ({
        text: root.innerText,
        controls: [...root.querySelectorAll('button,input,select,textarea')].map(node => ({
          tag: node.tagName, id: node.id, text: node.textContent, label: node.getAttribute('aria-label'),
          width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height,
        })),
        overflow: root.scrollWidth > root.clientWidth + 1,
      }))
      const duplicateIds = await page.evaluate(() => {
        const ids = [...document.querySelectorAll('[id]')].map(node => node.id)
        return ids.filter((id, index) => ids.indexOf(id) !== index)
      })
      assert.deepEqual(duplicateIds, [], id)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, id)
      receipts.push({ id, requested, width, images, ...observations })
    }
    // Inspect every assigned composition. Only changed states receive screenshot evidence.
    for (const id of ids) {
      const resolved = ({ eurotrain_latest: 'eurotrain_conflict', transaction_bulk_confirm: 'transaction_bulk',
        transaction_bulk_done: 'transaction_bulk' })[id] ?? id
      await start(id, resolved)
      await inspect(resolved, changed.has(id) && id === resolved ? await capture(id) : [], id)
      if (resolved !== id) flows.push({ width, name: 'guarded cold entry', requested: id, resolved })
    }
    console.log(`Inspected all ${ids.length} assigned entry compositions at ${width}px`)
    const { transactionFinishingFlows } = await import('./09-10-transactions-flows.mjs')
    await transactionFinishingFlows({ get page() { return page }, width, base, screen, wait, start, capture, flows })
    await context.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(consoleErrors, [])
  assert.deepEqual(apiRequests, [])
  passed = true
} finally {
  if (!passed && page && !page.isClosed()) {
    await page.screenshot({ path: resolve(output, 'failure.png'), animations: 'disabled' }).catch(() => {})
    await writeFile(resolve(output, 'failure.txt'), await page.locator('body').innerText().catch(() => ''))
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ passed, host: process.env.COMPUTERNAME,
    base, source: base ? BASE : git('rev-parse', 'HEAD'), tree: git('rev-parse', `${base ? BASE : 'HEAD'}^{tree}`),
    adminTree: git('rev-parse', `${base ? BASE : 'HEAD'}:admin/src`),
    status: git('status', '--porcelain'), browser: browser?.version(), receipts, flows, errors, consoleErrors, apiRequests,
  }, null, 2))
  await browser?.close()
  await server.close()
}
console.log(JSON.stringify({ passed, receipts: receipts.length, flows: flows.length, output }))
