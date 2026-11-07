import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the worktree')
await mkdir(output, { recursive: true })
const server = await startFinanceMockServer()
const browser = await launchBrowser()
try {
  const health = await fetch(ADMIN_URL)
  assert.equal(health.ok, true)
  assert.match(await health.text(), /@vite\/client/)
  for (const width of [1280, 390]) {
    for (const role of ['member', 'owner', 'admin', 'superuser']) {
      const superuser = role === 'superuser'
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => { errors.push(String(error)); console.error(error) })
      page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
      const open = async (path = '/comms', native = false) => {
        const query = new URLSearchParams({ role, super: superuser ? '1' : '0', path, native: native ? '1' : '0' })
        await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html?${query}`, { timeout: 180_000 })
        await page.locator('main').waitFor({ timeout: 60_000 })
      }
      await open()
      const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true })
      const finance = nav.getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true })
      assert.equal(await finance.count(), superuser ? 1 : 0)
      if (width === 1280) {
        assert.equal(await nav.getByRole('link', { name: 'Dev', exact: true }).count(), superuser ? 1 : 0)
      } else {
        const more = nav.getByRole('button', { name: 'More', exact: true })
        await more.click()
        const menu = page.getByRole('menu')
        await menu.waitFor()
        assert.equal(await menu.getByText('Dev', { exact: true }).count(), superuser ? 1 : 0)
        if (!superuser) assert.equal(await menu.getByText('Finance', { exact: true }).count(), 0)
      }
      await page.screenshot({ path: resolve(output, `sections-${role}-${width}.png`), animations: 'disabled' })
      for (const path of ['/finance', '/finance/overview', '/dev', '/dev/computers/preview', '/dev/preview/session',
        ...(!superuser ? ['/Finance/', '/DEV/computers/preview', '/%66inance', '/%64ev/preview/session'] : [])]) {
        await open(path)
        assert.equal(await page.locator('main').getAttribute('data-pathname'), superuser ? path : '/channels')
        if (!superuser) assert.equal(await page.locator('[data-finance-screen]').count(), 0)
      }
      if (width === 390) {
        await open('/comms', true)
        assert.equal(await page.locator('main').getByRole('link', { name: 'Finance', exact: true }).count(), superuser ? 1 : 0)
        await page.evaluate(() => window.__nessieToggleTabMenu())
        const menu = page.getByRole('menu')
        await menu.waitFor()
        assert.equal(await menu.getByText('Dev', { exact: true }).count(), superuser ? 1 : 0)
        assert.equal(await menu.getByText('Finance', { exact: true }).count(), 0)
        await page.screenshot({ path: resolve(output, `sections-native-${role}.png`), animations: 'disabled' })
      }
      assert.deepEqual(errors, [])
      await context.close()
      console.log(`PASS ${role}, ${width}px: navigation and all section deep links`)
    }
  }
} finally {
  await browser.close()
  await server.close()
}
