import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR')
await mkdir(output, { recursive: true })
const base = process.env.FINANCE_MENU_BASE === '1'
const server = await startFinanceMockServer()
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html`, { timeout: 180_000 })
    await page.getByRole('navigation', { name: 'Main navigation', exact: true })
      .getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true }).click()
    const menu = page.getByRole('navigation', { name: 'Finance', exact: true })
    await menu.getByRole('link', { name: 'Overview', exact: true }).waitFor()
    await page.evaluate(() => document.fonts.ready)
    if (!base) {
      const links = menu.getByRole('link')
      assert.equal(await links.count(), 10)
      for (const link of await links.all()) assert.equal(await link.locator('svg').count(), 1)
      assert.equal(await menu.locator('.sidebar-menu-header-label').count(), 0)
    }
    await menu.screenshot({ path: resolve(output, `menu-${width}.png`), animations: 'disabled' })
    await menu.getByRole('link', { name: 'Receipts', exact: true }).click()
    await page.locator('[data-finance-screen="receipts"]').waitFor()
    if (width === 1280) {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=access_lost`)
      const restricted = page.getByRole('navigation', { name: 'Finance', exact: true })
      await restricted.getByRole('link', { name: 'Clients', exact: true }).waitFor()
      if (!base) assert.equal(await restricted.getByRole('link').locator('svg').count(), 1)
      await restricted.screenshot({ path: resolve(output, 'restricted-1280.png'), animations: 'disabled' })
      await restricted.getByRole('link', { name: 'Clients', exact: true }).click()
      await page.locator('[data-finance-screen="clients_finance_off"]').waitFor()
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), base,
    flows: ['desktop Finance rail → Receipts', 'phone Finance tab → Receipts'],
  }, null, 2))
  console.log('Desktop and phone Finance menus render and open Receipts')
} finally {
  await browser.close()
  await server.close()
}
