import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startBusinessServer } from './business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const before = process.env.FINANCE_SHARED_FINISHING_BEFORE === '1'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const baseRevision = '0de3bcb8b2d282f216cc551a5986dce6d2f2f76b'
const checkoutRevision = git('rev-parse', 'HEAD')
const revision = before ? baseRevision : checkoutRevision, tree = git('rev-parse', `${revision}^{tree}`)
const dirty = git('status', '--porcelain')
await mkdir(output, { recursive: true })
const receipts = [], errors = [], requests = []
console.log(`Shared Finance capture source: ${revision}; immutable=${before}`)
const server = await startBusinessServer({ cacheName: `shared-finishing-${before ? 'before' : 'after'}`,
  immutableRevision: before ? baseRevision : undefined })
let browser, active
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    active = page; page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const settled = () => page.evaluate(async () => {
      await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
      await document.fonts.ready
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    const wait = async id => {
      await screen(id).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
      await settled()
    }
    const menu = async name => {
      const dialog = page.getByRole('dialog')
      for (let depth = 0; depth < 8 && await dialog.count(); depth++) {
        await dialog.last().getByRole('button', { name: 'Close', exact: true }).click(); await settled()
      }
      assert.equal(await dialog.count(), 0)
      if (width === 390 && !await page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) {
        await page.getByRole('button', { name: 'Finance menu', exact: true }).click()
      }
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
    }
    const capture = async (name, id) => {
      await settled()
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      const dialog = page.getByRole('dialog').last()
      receipts.push({ name, width, screen: id,
        text: await (await dialog.isVisible() ? dialog : screen(id)).innerText() })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name)
    }
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor({ timeout: 120000 })
    for (const [name, id, input] of [['Receipts', 'receipts', 'input_2'], ['Transactions', 'transactions', 'input_559'],
      ['Invoices', 'invoices', 'input_906'], ['Suppliers', 'suppliers', 'input_1073']]) {
      await menu(name); await wait(id)
      await page.locator(`#finance-${input}`).fill('NO-RECORD-FOR-SHARED-FINISHING')
      await page.getByText('No matching records.', { exact: true }).waitFor()
      await capture(`${id}-no-matches`, id)
      if (!before) {
        const empty = screen(id).locator('.admin-empty-state')
        assert.equal(await empty.count(), 1, id)
        await empty.getByRole('button', { name: 'Clear search', exact: true }).click()
      } else await page.getByRole('button', { name: 'Clear search', exact: true }).click()
      await wait(id)
      assert.equal(await page.locator(`#finance-${input}`).inputValue(), '')
    }
    await menu('Accounts'); await wait('accounts')
    await page.getByRole('row').filter({ hasText: 'Company card' })
      .or(page.getByRole('button', { name: /Company card/ })).first().click(); await wait('account_card')
    await page.getByRole('button', { name: 'Record card payment as transfer', exact: true }).click(); await wait('card_payment')
    await page.getByLabel('Amount paid · GBP', { exact: true }).fill('337.11')
    await page.getByLabel('Date paid', { exact: true }).fill('2026-11-09')
    await page.locator('[data-finance-node="button_2916"]:not([inert] *)').click(); await wait('card_payment_review')
    await capture('card-payment-review', 'card_payment_review')
    if (!before) {
      const text = await screen('card_payment_review').innerText()
      assert.match(text, /337\.11/); assert.match(text, /2026-11-09/)
      assert.equal(await screen('card_payment_review').getByText('Resulting balance', { exact: true }).count(), 0)
    }
    await page.getByRole('button', { name: 'Record card payment', exact: true }).click(); await wait('card_payment_recorded')
    await capture('card-payment-recorded', 'card_payment_recorded')
    if (!before) {
      const text = await screen('card_payment_recorded').innerText()
      assert.match(text, /337\.11/); assert.match(text, /2026-11-09/)
      assert.doesNotMatch(text, /4 November|£100\.00/)
    }
    for (const [reference, total] of [['ROOT-SUPPLIER-FIRST', '19.00'], ['ROOT-SUPPLIER-SECOND', '29.00']]) {
      await menu('Receipts'); await wait('receipts')
      await page.getByRole('button', { name: 'Add receipt manually', exact: true }).click(); await wait('receipt_manual')
      await page.locator('#finance-input_307').fill('Repeated supplier')
      await page.locator('#finance-input_308').fill(reference)
      await page.locator('#finance-input_309').fill('2026-11-09')
      await page.locator('#finance-input_314').fill(total)
      await page.getByRole('button', { name: 'Save for review', exact: true }).click(); await wait('receipt_saved')
    }
    await menu('Receipts'); await wait('receipts')
    await page.getByLabel('Search receipts', { exact: true }).fill('ROOT-SUPPLIER-SECOND')
    await settled(); await capture('same-supplier-reference', 'receipts')
    if (!before) await page.getByRole('row').filter({ hasText: 'ROOT-SUPPLIER-SECOND' }).waitFor()
    await context.close()
  }
  assert.deepEqual(errors, []); assert.deepEqual(requests, [])
  await writeFile(resolve(output, 'receipt.json'), JSON.stringify({ revision, tree, checkoutRevision, dirty, before,
    sourceMode: before ? 'immutable Git source overrides' : 'assigned worktree',
    host: process.env.COMPUTERNAME, receipts, errors, requests }, null, 2))
  console.log(`Shared Finance finishing: ${receipts.length} states, before=${before}, revision=${revision}`)
} catch (error) {
  if (active && !active.isClosed()) {
    await active.screenshot({ path: resolve(output, 'failure.png'), animations: 'disabled' }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), String(error) + '\n' + await active.locator('body').innerText())
  }
  throw error
} finally { await browser?.close(); await server.close() }
