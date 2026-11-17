import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from './lib/shell-boot-composer.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createTabletNavigationFixtures } from './tablet-sidebar-fixtures.mjs'

const baseline = process.env.TABLET_TEAM_MENU_BASELINE === '1'
const output = join(homedir(), '.nessie', 'testing', 'tablet-team-menu')
await mkdir(output, { recursive: true })
const server = await startAdmin({ workspaceSources: true })
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))

const createFixture = () => {
  const base = createTabletNavigationFixtures()
  return { respond: (route, request) => {
    const path = new URL(request.url()).pathname
    if (path === '/api/site-agent/pilot') {
      return route.fulfill({ json: { data: { enabled: false, canTeach: false } } })
    }
    if (path !== '/api/auth/me') return base.respond(route, request)
    return base.respond({ fulfill: (options) => {
      const body = JSON.parse(options.body)
      const account = body.data
      account.auth.providerType = 'uoa'
      account.uoaTeams = [
        { organizationId: account.context.organizationId, teamId: account.context.teamId,
          label: 'Delivery', orgName: 'Fixture organisation', active: true },
        { organizationId: account.context.organizationId, teamId: '88888888-8888-4888-8888-888888888889',
          label: 'Design', orgName: 'Fixture organisation', active: false },
      ]
      return route.fulfill({ ...options, body: JSON.stringify(body) })
    } }, request)
  } }
}

try {
  await warmAdmin(browser, '/admin/agents')
  const viewports = [
    ['portrait', 768, 1024], ['landscape', 1024, 768], ['narrow', 480, 800], ['keyboard', 768, 400],
  ]
  const cases = ['ios', 'android'].flatMap((platform) => viewports.map(([state, width, height]) =>
    ({ platform, state, width, height })))
  for (const { platform, state, width, height } of cases) {
    const anchorLeft = platform === 'ios' ? 56 : 16
    const reopenedAnchorLeft = platform === 'ios' ? 72 : 16
    const { context, page } = await createCommsPage(browser, createFixture(), width, height, false, true)
    await context.addInitScript((platform) => {
      window.__nessieNativeShell = { platform, formFactor: platform === 'ios' ? 'ipad' : 'tablet',
        navigation: 'sidebar', tabletToolbar: true }
      window.ReactNativeWebView = { postMessage: () => {} }
    }, platform)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    try {
      await page.goto(`${adminUrl}/admin/agents`)
      await page.locator('.admin-sidebar-rail').waitFor()
      await page.waitForFunction(() => typeof window.__nessieScreenBarAction === 'function'
        && typeof window.__nessieToggleTeamMenu === 'function')
      // Match each native button: iPad supplies its calculated offset, while
      // Android's NativeScreenBarRow sends a fixed 16-pixel leading inset.
      await page.evaluate((left) => window.__nessieScreenBarAction('shell', 'team', String(left)), anchorLeft)
      const menu = page.getByRole('menu', { name: 'Teams', exact: true })
      await menu.waitFor()
      await menu.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))
      await page.screenshot({ path: join(output, `${platform}-${baseline ? 'before' : 'after'}-${state}.png`) })
      if (!baseline) {
        const rect = await menu.boundingBox()
        assert.ok(rect && Math.abs(rect.x - anchorLeft) <= 1,
          `${platform} ${state}: team menu must follow the left-hand native trigger`)
        assert.ok(rect.y >= 8 && rect.y < 20, `${state}: team menu must open below the native toolbar`)
        assert.ok(rect.x + rect.width <= width - 8 && rect.y + rect.height <= height - 8,
          `${state}: team choices must stay inside the viewport`)
        await menu.getByRole('button', { name: 'Design, Fixture organisation', exact: true }).waitFor()
        await page.touchscreen.tap(width - 20, height - 20)
        await menu.waitFor({ state: 'hidden' })
        await page.evaluate((left) => window.__nessieScreenBarAction('shell', 'team', String(left)), reopenedAnchorLeft)
        await menu.waitFor()
        assert.ok(Math.abs((await menu.boundingBox()).x - reopenedAnchorLeft) <= 1,
          'Reopening must use the latest native anchor')
        await menu.getByRole('button', { name: 'Delivery, Fixture organisation', exact: true }).tap()
        await menu.waitFor({ state: 'hidden' })
        await page.evaluate(() => window.__nessieScreenBarAction('shell', 'account'))
        await page.getByRole('button', { name: 'Sign out', exact: true }).waitFor()
        const account = await page.locator('.admin-account-menu').boundingBox()
        assert.ok(account && account.x + account.width > width - 32, 'The account menu keeps its right-hand anchor')
        await page.keyboard.press('Escape')
      }
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
  console.log(`${baseline ? 'Captured baseline' : 'Passed native tablet team-menu journey'}: ${output}`)
} finally { await browser.close(); await server.stop() }
