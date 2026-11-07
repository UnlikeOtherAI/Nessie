import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR')
const server = await startFinanceMockServer()
const browser = await launchBrowser()
try {
  const views = [{ width: 1280, native: false }, { width: 390, native: false }, { width: 390, native: true }]
  for (const { width, native } of views) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    let releaseMenu
    const menuGate = new Promise(resolve => { releaseMenu = resolve })
    let menuRequested = false
    await page.route('**/FinanceSidebarContent.tsx*', async route => {
      menuRequested = true
      await menuGate
      await route.continue()
    })
    const errors = []
    page.on('pageerror', error => { errors.push(String(error)); console.error(String(error)) })
    page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html${native ? '?native=1' : ''}`, { timeout: 180_000 })
    const navigation = native ? page.locator('main') : page.getByRole('navigation', { name: 'Main navigation', exact: true })
    try { await navigation.waitFor({ timeout: 60_000 }) } catch (error) {
      console.error((await page.locator('body').innerHTML()).slice(0, 2400))
      await page.screenshot({ path: resolve(output, `entry-failure-${width}.png`) })
      throw error
    }
    const filename = `${native ? 'native-clients' : 'main-navigation'}-${width}-${process.env.FINANCE_NAV_BASE === '1' ? 'before' : 'after'}.png`
    await (width === 1280 ? page.locator('.admin-sidebar-rail') : navigation)
      .screenshot({ path: resolve(output, filename), animations: 'disabled' })
    if (process.env.FINANCE_NAV_BASE === '1') {
      assert.equal(await navigation.getByRole('link', { name: 'Finance', exact: true }).count(), 0)
    } else {
      const control = navigation.getByRole(width === 1280 || native ? 'link' : 'button', { name: 'Finance', exact: true })
      assert.equal(menuRequested, false, 'Finance data must not load before opening Finance')
      await control.click()
      await page.locator('[data-skeleton="list"]').waitFor()
      assert.equal(menuRequested, true)
      await page.screenshot({ path: resolve(output, `finance-menu-loading-${width}${native ? '-native' : ''}.png`),
        animations: 'disabled' })
      releaseMenu()
      if (width === 390) await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name: 'Overview', exact: true }).click()
      await page.locator('[data-finance-screen="overview"]').waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading mock screen' }).waitFor({ state: 'detached' })
      await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor({ state: width === 1280 ? 'visible' : 'hidden' })
      await page.screenshot({ path: resolve(output, `finance-entry-${width}${native ? '-native' : ''}.png`), animations: 'disabled' })
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Real Nessie navigation reaches Finance on desktop, browser phone and installed-shell Clients menu')
  await writeFile(resolve(output, `entry-${process.env.FINANCE_NAV_BASE === '1' ? 'base' : 'final'}-results.json`),
    JSON.stringify({ revision: process.env.FINANCE_SOURCE_REVISION, views }, null, 2))
} finally {
  await browser.close()
  await server.close()
}
