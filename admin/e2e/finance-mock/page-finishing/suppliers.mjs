import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from '../implementation/business-server.mjs'

const base = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const before = process.env.FINANCE_SUPPLIER_LAYOUT_BASE === '1'
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = before ? base : git('rev-parse', 'HEAD')
const source = { revision, tree: git('rev-parse', `${revision}^{tree}`), status: git('status', '--short'),
  before, host: process.env.COMPUTERNAME, node: process.version }
const productFiles = ['supplier-projection.ts', 'business-projection.ts', 'FinanceRecordActions.tsx']
  .map(file => `admin/src/components/features/finance/${file}`)
const baseBlobs = Object.fromEntries(productFiles.map(path => [path, git('rev-parse', `${base}:${path}`)]))
const assignments = JSON.parse(await readFile('docs/testing/finance-mock/completeness-20261107/layout/assignments.json', 'utf8'))
const ids = assignments.groups.find(group => group.id === '17').ids
const changed = new Set(['supplier', 'supplier_cafe', 'supplier_power', 'supplier_eurotrain', 'supplier_merge',
  'supplier_merge_confirm', 'suppliers', 'payables', 'supplier_pay', 'supplier_pay_confirm',
  'supplier_pay_new', 'supplier_pay_new_confirm', 'supplier_bill', 'suppliers_page_2'])
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ immutableRevision: before ? base : undefined,
  cacheName: before ? 'supplier-layout-base' : 'supplier-layout-final' })
let browser, currentPage
const results = [], captures = []
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    console.log(`Supplier ${before ? 'base' : 'final'} layouts and ordinary flows at ${width}px`)
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    currentPage = page
    page.setDefaultTimeout(25000)
    page.setDefaultNavigationTimeout(120000)
    const errors = [], requests = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const foreground = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const ready = async id => {
      await foreground(id).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
      await page.evaluate(async () => {
        await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
        await document.fonts.ready
        await Promise.all([...document.images].map(image => image.decode().catch(() => undefined)))
        await Promise.all(document.getAnimations().filter(animation => animation.playState === 'running'
          && Number.isFinite(animation.effect?.getComputedTiming().endTime))
          .map(animation => animation.finished.catch(() => undefined)))
      })
    }
    const direct = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`)
      const actual = ({ supplier_bill_paid: 'supplier_bill', suppliers_no_matches: 'suppliers' })[id] ?? id
      await ready(actual)
      return actual
    }
    const button = name => page.getByRole('button', { name, exact: true })
    const click = async (name, id) => { await button(name).click(); await ready(id) }
    const data = () => page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      let value
      updateFinanceMock(session => { value = structuredClone(session); return session })
      return value
    })
    const capture = async (state, id) => {
      await ready(id)
      // Discover the actual owning scroller, including a dialog's scrollable content.
      const handle = await foreground(id).evaluateHandle(element => {
        for (let current = element; current; current = current.parentElement) {
          if (current.scrollHeight > current.clientHeight + 1
            && /auto|scroll/.test(getComputedStyle(current).overflowY)) return current
        }
        return [...element.querySelectorAll('*')].find(current => current.scrollHeight > current.clientHeight + 1
          && /auto|scroll/.test(getComputedStyle(current).overflowY)) ?? element
      })
      const size = await handle.evaluate(element => ({ height: element.clientHeight, total: element.scrollHeight }))
      const positions = [0]
      if (size.total > size.height + 1) {
        const step = Math.max(1, size.height - 40)
        for (let top = step; top < size.total - size.height; top += step) {
          positions.push(top)
        }
        positions.push(size.total - size.height)
      }
      const images = []
      for (const [segment, top] of [...new Set(positions)].entries()) {
        await handle.evaluate((element, value) => { element.scrollTop = value }, top)
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
        const path = resolve(output, `${state}-${width}-${segment}.png`)
        await page.screenshot({ path, animations: 'disabled' })
        images.push({ path, top })
      }
      await handle.evaluate(element => { element.scrollTop = 0 })
      await handle.dispose()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, state)
      captures.push({ state, id, width, images, scroller: size,
        route: await page.locator('main[data-pathname]').getAttribute('data-pathname') })
    }
    for (const id of ids) {
      const actual = await direct(id)
      results.push({ id, actual, width, text: await foreground(actual).innerText(),
        dialog: await page.getByRole('dialog').count(),
        overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        structure: await foreground(actual).evaluate(element => ({ facts: element.querySelectorAll('dl').length,
          tables: element.querySelectorAll('table').length, footers: element.querySelectorAll('.admin-page-footer').length,
          controls: [...element.querySelectorAll('button,input,select')].map(control => ({ tag: control.tagName,
            text: control.textContent, label: control.getAttribute('aria-label'), id: control.id })),
          images: [...element.querySelectorAll('img')].map(image => ({ alt: image.alt,
            width: image.clientWidth, height: image.clientHeight, naturalWidth: image.naturalWidth,
            src: image.src.startsWith('data:') ? image.src : undefined })) })) })
      if (changed.has(id)) await capture(id, id)
    }
    const start = async name => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`)
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
      await ready(name.toLowerCase())
    }
    const { supplierLayoutFlows } = await import('./suppliers-flows.mjs')
    await supplierLayoutFlows({ page, before, width, ready, direct, start, button, click, data, capture, results })
    assert.deepEqual(errors, [])
    assert.deepEqual(requests, [])
    results.push({ width, errors, requests })
    await context.close()
  }
  if (!before) {
    assert.equal(source.status, '', 'Final evidence requires clean committed source')
    assert.equal(git('status', '--short'), '', 'Source changed during acceptance')
    assert.equal(git('rev-parse', 'HEAD'), revision, 'Revision changed during acceptance')
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ source, baseBlobs, url: ADMIN_URL,
    browser: browser.version(), captures, results, finishedAt: new Date().toISOString() }, null, 2))
  console.log(JSON.stringify({ revision, before, captures: captures.length, observations: results.length }))
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await currentPage.locator('body').innerText()}`)
  }
  throw error
} finally {
  await browser?.close()
  await server.close()
}
