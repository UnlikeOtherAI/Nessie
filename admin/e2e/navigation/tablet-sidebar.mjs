import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from './lib/shell-boot-composer.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createTabletNavigationFixtures } from './tablet-sidebar-fixtures.mjs'

const baseline = process.env.TABLET_SIDEBAR_BASELINE === '1'
const nativeToolbar = !baseline && process.env.TABLET_NATIVE_TOOLBAR !== '0'
const output = join(homedir(), '.nessie', 'testing', 'tablet-sidebar')
await mkdir(output, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/comms')
  for (const platform of ['ios', 'android']) {
    for (const navigation of baseline ? ['sidebar'] : ['tabs', 'sidebar']) {
      const { context, page } = await createCommsPage(browser, createTabletNavigationFixtures(), 768, 1024)
      await context.addInitScript(({ platform, navigation, baseline, nativeToolbar }) => {
        window.__nessieNativeShell = { platform, navigation, tabletToolbar: navigation === 'sidebar' && nativeToolbar,
          formFactor: platform === 'ios' ? 'ipad' : navigation === 'sidebar' && !baseline ? 'tablet' : 'phone' }
        window.ReactNativeWebView = { postMessage: () => {} }
      }, { platform, navigation, baseline, nativeToolbar })
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      try {
        await page.goto(`${adminUrl}/comms`)
        await page.locator('.admin-frame').waitFor()
        const rail = page.locator('.admin-sidebar-rail')
        assert.equal(await rail.count(), navigation === 'sidebar' && !baseline ? 1 : 0)
        assert.equal(await page.locator('.mobile-tabbar').count(), 0)
        await page.locator('.comms-dashboard, main h1, [data-phone-root-scroll]').first().waitFor()
        await page.screenshot({ path: join(output, `${platform}-${navigation}-portrait.png`) })
        if (navigation === 'sidebar') {
          if (baseline) await page.goto(`${adminUrl}/admin/agents`)
          else await rail.getByRole('link', { name: 'Admin', exact: true }).click()
          await page.waitForURL((url) => url.pathname === '/admin/agents')
          if (nativeToolbar) {
            assert.equal(await rail.getByRole('button', { name: 'Account menu', exact: true }).count(), 0)
            await page.waitForFunction(() => typeof window.__nessieScreenBarAction === 'function')
            const statuses = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/statuses')
            await page.evaluate(() => window.__nessieScreenBarAction('shell', 'account'))
            await statuses
            await page.getByRole('button', { name: 'Sign out', exact: true }).waitFor()
            await page.getByRole('link', { name: 'Set up a status', exact: true }).waitFor()
            await page.keyboard.press('Escape')
          }
          for (const [state, width, height] of [
            ['portrait', 768, 1024],
            ['landscape', 1024, 768], ['keyboard', 768, 400], ['narrow', 480, 800],
          ]) {
            await page.setViewportSize({ width, height })
            if (!baseline) await rail.waitFor({ state: 'visible' })
            assert.equal(await page.locator('.admin-topbar').count(), baseline || nativeToolbar ? 0 : 1)
            await page.getByRole('heading', { name: 'Agents', exact: true }).waitFor()
            await page.screenshot({ path: join(output, `${platform}-${baseline ? 'before' : 'after'}-${state}.png`) })
          }
          if (!baseline) {
            await rail.getByRole('link', { name: 'Clients', exact: true }).click()
            await page.waitForURL((url) => url.pathname.startsWith('/comms'))
          }
        }
        assert.deepEqual(errors, [])
      } finally { await context.close() }
    }
    const { context, page } = await createCommsPage(browser, createTabletNavigationFixtures(), 390, 844)
    await context.addInitScript((platform) => {
      window.__nessieNativeShell = { platform, navigation: 'tabs', formFactor: 'phone' }
      window.ReactNativeWebView = { postMessage: () => {} }
    }, platform)
    try {
      await page.goto(`${adminUrl}/comms`)
      await page.locator('.admin-frame.has-native-phone-tabbar').waitFor()
      assert.equal(await page.locator('.admin-sidebar-rail').count(), 0)
      assert.equal(await page.locator('.admin-topbar').count(), 0)
    } finally { await context.close() }
  }
  console.log(`Tablet sidebar and unchanged phone chrome passed: ${output}`)
} finally {
  await browser.close()
  await admin.stop()
}
