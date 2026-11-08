import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { relative, resolve } from 'node:path'
import { startBusinessServer } from './business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
import { receiptIntegritySources } from './receipt-integrity-sources.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const base = process.env.FINANCE_RECEIPT_INTEGRITY_BASE === '1'
const requiredBase = 'dd698b89b23f20b625c31f68298fd201045b7304'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', cwd: REPO_ROOT }).trim()
const revision = base ? requiredBase : git('rev-parse', 'HEAD'), tree = git('rev-parse', `${revision}^{tree}`)
const dirty = git('status', '--porcelain')
if (!base && dirty) throw new Error('Final acceptance requires a clean committed source')
await mkdir(resolve(output, 'downloads'), { recursive: true })
const rootSources = new Set(['admin/src/pages/FinancePage.tsx', 'admin/src/navigation/finance-surfaces.ts'])
const server = await startBusinessServer({ immutableRevision: base ? requiredBase : undefined,
  cacheName: `receipt-integrity-${base ? 'before' : 'after'}`, plugins: base ? [{
    name: 'receipt-integrity-required-base', enforce: 'pre', load(id) {
      const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
      if (rootSources.has(path)) return git('show', `${requiredBase}:${path}`)
    },
  }] : [] })
const results = [], downloads = [], observations = []
let browser, currentPage
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    console.log(`Receipt integrity ${base ? 'actual base observations' : 'acceptance'} at ${width}px`)
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage(), errors = [], requests = []
    currentPage = page; page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const settled = () => page.evaluate(async () => {
      await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
      await document.fonts.ready
      await Promise.all([...document.images].filter(image => image.offsetParent)
        .map(image => image.decode().catch(() => undefined)))
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    const wait = async id => { await screen(id).waitFor(); await settled() }
    const click = async name => { await page.getByRole('button', { name, exact: true }).click(); await settled() }
    const node = async id => { await page.locator(`[data-finance-node="${id}"]:not([inert] *)`).click(); await settled() }
    const tab = async name => {
      const target = page.getByRole('tab', { name, exact: true })
      if (await target.isVisible()) await target.click()
      else { await page.locator(`button.tabbar-trigger[aria-label*="${name}"]`).click()
        await page.getByRole('option', { name, exact: true }).click() }
      await settled()
    }
    const menu = async name => {
      if (width === 390) await click('Finance menu')
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
      await wait(name.toLowerCase())
    }
    const start = async () => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu&assistant=1`)
      await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name: 'Receipts', exact: true }).click()
      await wait('receipts')
    }
    const openOffice = async () => {
      await page.getByLabel('Search receipts', { exact: true }).fill('OfficeLab')
      await page.getByRole('row').filter({ hasText: 'first upload' }).click()
      await wait('receipt_review')
    }
    const data = () => page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      let result; updateFinanceMock(current => { result = structuredClone(current); return current }); return result
    })
    const capture = async name => {
      await settled()
      const visible = page.locator('[data-finance-screen]:not([inert] *)').filter({ visible: true }).last()
      const scroller = visible.locator('[data-page-body]').first()
      await visible.evaluate(root => { for (const element of root.querySelectorAll('*')) {
        if (element.scrollHeight > element.clientHeight + 5 && getComputedStyle(element).overflowY === 'auto') element.scrollTop = 0
      } })
      await settled()
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      const scrolls = await visible.evaluate(root => [...root.querySelectorAll('*')].filter(element =>
        element.scrollHeight > element.clientHeight + 40 && ['auto', 'scroll'].includes(getComputedStyle(element).overflowY))
        .map(element => ({ height: element.clientHeight, scroll: element.scrollHeight })))
      if (scrolls.length) {
        await visible.evaluate(root => { for (const element of root.querySelectorAll('*')) {
          if (element.scrollHeight > element.clientHeight + 40 && ['auto', 'scroll'].includes(getComputedStyle(element).overflowY)) {
            element.scrollTop = element.scrollHeight
          }
        } }); await settled()
        await page.screenshot({ path: resolve(output, `${name}-bottom-${width}.png`), animations: 'disabled' })
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, name)
      results.push({ name, width, text: await visible.innerText(), scrolls, scrollerCount: await scroller.count() })
    }
    const download = async (name, action, bytes) => {
      const pending = page.waitForEvent('download'); await action(); const file = await pending
      const path = resolve(output, 'downloads', `${width}-${name}`); await file.saveAs(path)
      const actual = await readFile(path), sha256 = createHash('sha256').update(actual).digest('hex')
      if (bytes) assert.deepEqual(actual, bytes)
      downloads.push({ width, name, filename: file.suggestedFilename(), sha256, size: actual.length })
    }

    await start(); await openOffice(); await tab('Line items'); await wait('receipt_lines')
    await click('Add line'); await wait('receipt_line_new')
    await page.getByLabel('Description', { exact: true }).fill('Fractional paper')
    await page.getByLabel('Quantity', { exact: true }).fill('0')
    await page.getByLabel('Unit price', { exact: true }).fill('1.00')
    await page.getByLabel('Tax treatment', { exact: true }).selectOption('Zero rated')
    await click('Save line'); assert.equal(await page.getByLabel('Quantity', { exact: true }).getAttribute('aria-invalid'), 'true')
    await page.getByLabel('Quantity', { exact: true }).fill('0.145'); await click('Cancel'); await wait('receipt_lines')
    assert.equal((await data()).records.receipts.byId.office.lines.length, 1)
    await click('Add line'); await page.getByLabel('Description', { exact: true }).fill('Fractional paper')
    await page.getByLabel('Quantity', { exact: true }).fill('0.145'); await page.getByLabel('Unit price', { exact: true }).fill('1.00')
    await page.getByLabel('Tax treatment', { exact: true }).selectOption('Zero rated'); await click('Save line'); await wait('receipt_lines')
    await capture('fractional-line-total')
    assert.match(await screen('receipt_lines').innerText(), base ? /£120\.14/ : /£120\.15/)
    await tab('Details'); await wait('receipt_review')
    await page.getByLabel('Net amount', { exact: true }).fill('100.15'); await page.getByLabel('Total amount', { exact: true }).fill('120.15')
    await click('Mark ready')
    if (base) {
      assert.equal(await page.getByLabel('Total amount', { exact: true }).getAttribute('aria-invalid'), 'true')
      observations.push({ finding: 'PF01-002', width, observed: 'Exact 100.15 + 20.00 = 120.15 rejected as line mismatch' })
    } else await wait('receipt_ready_linked')
    await capture('rounded-document-outcome')
    if (!base) {
      await click('Edit receipt'); await tab('Line items')
      await page.getByRole('button', { name: /Fractional paper/ }).click(); await wait('receipt_line_new')
      await page.getByLabel('Quantity', { exact: true }).fill('0.155'); await click('Cancel')
      assert.equal((await data()).records.receipts.byId.office.lines[1].quantity, '0.145')
      await page.getByRole('button', { name: /Fractional paper/ }).click(); await page.getByLabel('Quantity', { exact: true }).fill('0.155')
      await click('Save line'); assert.equal((await data()).records.receipts.byId.office.lines.length, 2)
      await page.getByRole('button', { name: /Fractional paper/ }).click(); await click('Remove line')
      await page.getByRole('dialog', { name: 'Remove this line?', exact: true }).getByRole('button', { name: 'Cancel', exact: true }).click()
      assert.equal((await data()).records.receipts.byId.office.lines.length, 2)
      await click('Remove line'); await page.getByRole('dialog', { name: 'Remove this line?', exact: true })
        .getByRole('button', { name: 'Remove line', exact: true }).click(); await wait('receipt_lines')
      assert.equal((await data()).records.receipts.byId.office.lines.length, 1)
    }
    await receiptIntegritySources({ page, width, base, start, openOffice, tab, menu, click, node,
      wait, data, capture, download, observations })
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    await context.close()
  }
  assert.equal(git('rev-parse', 'HEAD'), base ? git('rev-parse', 'HEAD') : revision)
  if (!base) assert.equal(git('status', '--porcelain'), '')
  await writeFile(resolve(output, 'receipt.json'), JSON.stringify({ revision, tree, dirty, requiredBase, base,
    environment: { host: process.env.COMPUTERNAME, node: process.version, browser: 'headless Chrome', api: false, database: false },
    results, observations, downloads }, null, 2))
  console.log(JSON.stringify({ revision, tree, base, states: results.length,
    downloads: downloads.length, observations }))
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await currentPage.locator('body').innerText()}`)
  }
  throw error
} finally { await browser?.close(); await server.close() }
