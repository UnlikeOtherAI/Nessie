import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { ADMIN_URL } from './lib/config.mjs'
import { startShellFixtureServer } from '../support/shell-server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the worktree')
await mkdir(output, { recursive: true })
const server = await startShellFixtureServer()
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
        const query = new URLSearchParams({
          role: superuser ? 'member' : role,
          super: superuser ? '1' : '0',
          path,
          native: native ? '1' : '0',
        })
        await page.goto(`${ADMIN_URL}/e2e/support/shell-entry.html?${query}`, { timeout: 180_000 })
        await page.locator('main').waitFor({ timeout: 60_000 })
      }
      await open()
      const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true })
      const finance = nav.getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true })
      await finance.waitFor()
      if (width === 1280) {
        await nav.getByRole('link', { name: 'Dev', exact: true }).click()
      } else {
        const dev = nav.getByRole('button', { name: 'Dev', exact: true })
        if (await dev.isVisible()) await dev.click()
        else {
          await nav.getByRole('button', { name: 'More', exact: true }).click()
          await page.getByRole('menuitem', { name: 'Dev', exact: true }).click()
        }
      }
      await page.locator('main[data-pathname="/dev"]').waitFor()
      await finance.click()
      await page.locator('main[data-pathname="/finance"]').waitFor()
      await page.screenshot({ path: resolve(output, `sections-${role}-${width}.png`), animations: 'disabled' })
      if (!superuser) {
        await open('/finance/live')
        const home = page.locator('[data-finance-live="home"]')
        await home.getByRole('status').filter({
          hasText: 'Finance is being tried out with a few teams.',
        }).waitFor()
        assert.equal(await home.getByText('Choose client', { exact: true }).count(), 0)
        assert.equal(await home.getByRole('button', { name: 'See an example' }).count(), 0)
        await home.getByRole('button', { name: 'My pay and expenses' }).click()
        await page.locator('main[data-pathname="/finance/live/me"]').waitFor()
      }
      for (const path of ['/finance', '/finance/live', '/dev', '/dev/computers/preview', '/dev/preview/session',
        '/Finance/', '/DEV/computers/preview', '/%66inance', '/%64ev/preview/session']) {
        await open(path)
        assert.equal(await page.locator('main').getAttribute('data-pathname'), path)
      }
      if (width === 390) {
        await open('/comms', true)
        await page.locator('main').getByRole('link', { name: 'Finance', exact: true }).waitFor()
        await page.evaluate(() => window.__nessieToggleTabMenu())
        const menu = page.getByRole('menu')
        await menu.waitFor()
        await menu.getByRole('menuitem', { name: 'Dev', exact: true }).waitFor()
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
