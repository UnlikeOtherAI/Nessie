import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from './lib/shell-boot-composer.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createTabletNavigationFixtures } from './tablet-sidebar-fixtures.mjs'

const before = process.env.TABLET_ACCOUNT_BASELINE === '1'
const output = join(homedir(), '.nessie/testing/startup-appearance')
await mkdir(output, { recursive: true })
const server = await startAdmin()
const browser = withShellBoot(await chromium.launch({ headless: true }))
try {
  await warmAdmin(browser, '/admin/agents')
  for (const width of [1366, 820]) {
    const base = createTabletNavigationFixtures()
    const fixture = { respond: (route, request) => {
      if (new URL(request.url()).pathname === '/api/auth/me') {
        return base.respond({ fulfill: (options) => {
          const body = JSON.parse(options.body)
          const account = body.data
          account.auth.providerType = 'uoa'
          account.uoaTeams = [{ organizationId: account.context.organizationId, teamId: account.context.teamId,
            label: 'Delivery', orgName: 'Fixture organisation', active: true }]
          return route.fulfill({ ...options, body: JSON.stringify(body) })
        } }, request)
      }
      if (new URL(request.url()).pathname === '/api/site-agent/pilot') {
        return route.fulfill({ json: { data: { enabled: false, canTeach: false } } })
      }
      return base.respond(route, request)
    } }
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    await context.addInitScript(() => {
      window.__nessieNativeShell = { platform: 'ios', formFactor: 'ipad', navigation: 'sidebar', tabletToolbar: true }
      window.ReactNativeWebView = { postMessage: () => {} }
      localStorage.setItem('nessie.help.site-agent:/admin/agents', 'open')
    })
    try {
      await page.goto(`${adminUrl}/admin/agents`)
      await page.getByRole('heading', { name: 'Agents', exact: true, includeHidden: true }).waitFor({ state: 'attached' })
      await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
      assert.equal(await page.locator('.admin-sidebar-rail').count(), 1)
      assert.equal(await page.locator('.admin-topbar').count(), 0)
      await page.evaluate(() => window.__nessieScreenBarAction('shell', 'account'))
      const signOut = page.getByRole('button', { name: 'Sign out', exact: true })
      await signOut.waitFor()
      const menu = page.locator('.admin-account-menu')
      await menu.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))
      await page.screenshot({ path: join(output, `account-help-${before ? 'before' : 'after'}-${width}.png`) })
      if (!before) {
        await page.waitForFunction(() => Boolean(document.activeElement?.closest('.admin-account-menu')))
        assert.equal(await signOut.evaluate((element) => {
          const rect = element.getBoundingClientRect()
          return element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
        }), true, 'Account actions must receive taps above Page assistant')
        await page.keyboard.press('Escape')
        await menu.waitFor({ state: 'hidden' })
        await page.evaluate(() => window.__nessieScreenBarAction('shell', 'account'))
        await signOut.waitFor()
        // The real control remains reachable without dismissing the helper.
        await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('en-GB')
        await page.keyboard.press('Escape')
        await menu.waitFor({ state: 'hidden' })
        await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
        await page.evaluate(() => window.__nessieScreenBarAction('shell', 'account'))
        await page.getByRole('button', { name: 'One-off login code', exact: true }).click()
        await page.getByRole('dialog', { name: 'One-off login code', exact: true }).waitFor()
        await page.waitForFunction(() => {
          const rail = document.querySelector('[data-nessie-assistant-panel][data-nessie-site-agent-ignore]')
          return rail && getComputedStyle(rail).zIndex === '75'
        })
        await page.keyboard.press('Escape')
        await page.getByRole('dialog', { name: 'One-off login code', exact: true }).waitFor({ state: 'hidden' })
        for (const doorway of ['team', 'overflow']) {
          await page.evaluate((id) => id === 'team' ? window.__nessieToggleTeamMenu()
            : window.__nessieScreenBarMenu('shell', null, ['alerts', 'search']), doorway)
          const panel = page.getByRole('menu').filter({ visible: true })
          await panel.waitFor()
          assert.equal(await panel.evaluate((element) => getComputedStyle(element).zIndex), '76')
          await page.keyboard.press('Escape')
          await panel.waitFor({ state: 'hidden' })
          await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
        }
      }
    } catch (error) {
      console.error({ width, text: await page.locator('body').innerText() })
      await page.screenshot({ path: join(output, 'account-help-failure.png') })
      throw error
    } finally { await context.close() }
  }
  console.log(`Tablet account menu above Help checked: ${output}`)
} finally { await browser.close(); await server.stop() }
