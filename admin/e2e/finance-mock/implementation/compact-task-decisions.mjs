import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { COMPACT_TASK_BASE, startCompactTaskServer } from './compact-tasks-server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim()
const baseTree = execFileSync('git', ['rev-parse', `${COMPACT_TASK_BASE}^{tree}`], { encoding: 'utf8' }).trim()
const status = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()
for (const base of [true, false]) {
  const destination = resolve(output, 'decisions', base ? 'before' : 'after')
  await mkdir(destination, { recursive: true })
  const server = await startCompactTaskServer(base)
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  const browser = await launchBrowser()
  const receipts = []
  let currentPage
  try {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
      const page = await context.newPage()
      currentPage = page
      page.setDefaultTimeout(15000)
      page.setDefaultNavigationTimeout(120000)
      const errors = [], requests = []
      page.on('pageerror', error => errors.push(String(error)))
      page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
      const start = async id => {
        await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`, { waitUntil: 'domcontentloaded' })
        await page.locator(`[data-finance-screen="${id}"]`).last().waitFor()
        await page.locator(`[data-finance-screen="${id}"]`).last()
          .getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      }
      const capture = async id => {
        await page.evaluate(async () => {
          await document.fonts.ready
          await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
          await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity)
            .map(a => a.finished.catch(() => undefined)))
        })
        await page.screenshot({ path: resolve(destination, `${id}-${width}.png`), animations: 'disabled' })
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        receipts.push({ id, width, height: 900,
          pathname: await page.locator('main[data-pathname]').getAttribute('data-pathname'),
          dialogs: await page.getByRole('dialog').count(), body: await page.locator('body').innerText() })
      }
      for (const id of ['overview_customise', 'team_switch', 'transaction_location', 'invoice_filters',
        'invoice_issue', 'template_transfer', 'receipt_delete']) {
        await start(id)
        assert.equal(await page.getByRole('dialog').count(), base ? 0 : 1, id)
        await capture(id)
        if (base) await page.locator(`[data-finance-screen="${id}"] button[aria-label]`).first().click()
        else await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
        await page.waitForFunction(id => document.querySelector('main[data-pathname]')?.getAttribute('data-pathname')
          !== `/finance/${id}`, id)
        assert.equal(await page.getByRole('dialog').count(), 0, `${id} closed`)
      }
      await start('receipt_lines')
      await page.locator('[data-finance-node^="receipt-line-edit:"]').first().click()
      await page.locator('[data-finance-screen="receipt_line_new"]').waitFor()
      await capture('receipt-line-existing')
      await page.getByRole('button', { name: 'Remove line', exact: true }).click()
      await page.getByRole('dialog', { name: 'Remove this line?', exact: true }).waitFor()
      assert.equal(await page.getByRole('dialog').count(), base ? 1 : 2)
      await capture('receipt-line-remove-confirm')
      await page.keyboard.press('Escape')
      await page.waitForFunction(expected => [...document.querySelectorAll('[role="dialog"]')]
        .filter(node => node.getClientRects().length && !node.closest('[hidden]')).length === expected, base ? 0 : 1)
      const editor = base ? page : page.getByRole('dialog')
      assert.equal(await editor.getByLabel('Description', { exact: true }).inputValue(), 'Paper')
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('main[data-pathname]')?.getAttribute('data-pathname')
        === '/finance/receipt_lines')
      assert.deepEqual(errors, [])
      assert.deepEqual(requests, [])
      receipts.push({ id: 'runtime-and-network', width, errors, requests })
      await context.close()
    }
    await writeFile(resolve(destination, 'results.json'), JSON.stringify({ revision: base ? COMPACT_TASK_BASE : revision,
      checkoutRevision: revision, tree: base ? baseTree : tree, checkoutTree: tree, status,
      sourceMode: base ? 'immutable base overrides' : 'assigned worktree',
      host: process.env.COMPUTERNAME, receipts }, null, 2))
    console.log(`PASS ${receipts.length} compact decision receipts (${base ? 'base' : 'final'})`)
  } catch (error) {
    await currentPage?.screenshot({ path: resolve(destination, 'failure.png') }).catch(() => undefined)
    throw error
  } finally { await browser.close(); await server.close() }
}
