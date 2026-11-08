import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from './business-server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
process.env.NAV_E2E_HEADED = '0'
await mkdir(output, { recursive: true })
const baseline = process.env.FINANCE_SUPPLIER_BASE === '1'
const baseRevision = 'f1aaa86f7885b083d7985d2f318b73110f2dbf4f'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = { head: baseline ? baseRevision : git('rev-parse', 'HEAD'),
  tree: git('rev-parse', `${baseline ? baseRevision : 'HEAD'}^{tree}`),
  status: git('status', '--short'), host: process.env.COMPUTERNAME, node: process.version, baseline }
const server = await startBusinessServer({ immutableRevision: baseline ? baseRevision : undefined,
  cacheName: baseline ? 'supplier-before' : 'supplier-after' })
const results = []
let currentPage, browser
try {
  browser = await launchBrowser()
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    currentPage = page
    page.setDefaultTimeout(20000)
    page.setDefaultNavigationTimeout(120000)
    const errors = [], requests = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const button = name => name === 'Back' ? page.getByRole('button', { name: /^Back/ })
      .or(page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }))
      : page.getByRole('button', { name, exact: true })
    const foreground = () => page.locator('[data-finance-screen]:not([inert] *)').filter({ visible: true })
    const ready = async id => {
      await page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true }).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
    }
    const direct = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`)
      await ready(id)
    }
    const start = async name => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`)
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link',
        { name, exact: true }).click()
      await ready(name.toLowerCase())
    }
    const data = () => page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      let result
      updateFinanceMock(current => { result = structuredClone(current); return current })
      return result
    })
    const capture = async state => {
      if (width === 1280 && !await page.getByRole('dialog').count()) {
        await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
      }
      if (width === 390 && ['picker-created-receipt-draft', 'receipt-explicit-defaults',
        'uploaded-receipt-defaults'].includes(state)) {
        await page.locator('#finance-input_286').scrollIntoViewIfNeeded()
      }
      await page.evaluate(async () => {
        const { whenStackSettled } = await import('/src/navigation/transition-state.ts')
        await whenStackSettled()
        await document.fonts.ready
        await Promise.all(document.getAnimations().filter(animation => animation.playState === 'running'
          && Number.isFinite(animation.effect?.getComputedTiming().endTime))
          .map(animation => animation.finished.catch(() => undefined)))
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
      await page.screenshot({ path: resolve(output, `${state}-${width}.png`), animations: 'disabled' })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, state)
      const snapshot = await data()
      results.push({ state, width, route: await page.locator('main[data-pathname]').getAttribute('data-pathname'),
        text: await foreground().innerText(),
        savedReceipts: Object.values(snapshot.records.receipts.byId).map(receipt => ({ id: receipt.id,
          supplierId: receipt.values.supplierId, reference: receipt.values.reference, status: receipt.status,
          total: receipt.values.total, currency: receipt.values.currency, revision: receipt.revision })),
        drafts: snapshot.records.receipts.drafts, suppliers: snapshot.records.business.suppliers })
    }
    {
      await start('Suppliers')
      await page.getByRole('row', { name: /OfficeLab/ }).click()
      await ready('supplier')
      await capture('supplier-profile')
      await button('Supplier defaults').click()
      await ready('supplier_defaults')
      await capture('supplier-defaults')
      for (const id of ['supplier_picker', 'supplier_merge', 'supplier_merge_confirm', 'receipt_manual']) {
        await direct(id)
        await capture(id.replaceAll('_', '-'))
      }
    }
    if (baseline) {
      const { supplierJoinBase } = await import('./supplier-joins-base.mjs')
      await supplierJoinBase({ page, button, ready, direct, start, capture, data })
    } else {
      const { supplierJoinFlows } = await import('./supplier-joins-flows.mjs')
      await supplierJoinFlows({ page, button, ready, direct, start, data, capture })
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(requests, [])
    results.push({ width, runtimeErrors: errors, financeRequests: requests })
    await context.close()
  }
  if (!baseline) {
    assert.equal(revision.status, '', 'Final acceptance requires a clean committed source')
    assert.equal(git('rev-parse', 'HEAD'), revision.head, 'Source revision changed during acceptance')
    assert.equal(git('status', '--short'), '', 'Source changed during acceptance')
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ revision, results,
    browser: browser.version(), url: ADMIN_URL, finishedAt: new Date().toISOString() }, null, 2))
  console.log(JSON.stringify({ revision, states: results.filter(item => item.state).length }))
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
