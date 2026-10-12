import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { createCommsFixtures } from '../comms/fixtures.mjs'
import { installShell } from '../dashboard-designer/shell.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const shots = process.env.ANNOUNCEMENT_STRIP_SHOTS_DIR
  || join(homedir(), '.nessie', 'testing', 'announcement-strip')
const dismissedKey = 'nessie.announcement.dismissedRevision'
const cases = [
  { name: 'windows', width: 1280 },
  { name: 'linux', width: 1280 },
  { name: 'macos', width: 1280 },
  { name: 'web', width: 1280 },
  { name: 'phone', width: 390 },
]

await mkdir(shots, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  const html = await (await fetch(ADMIN_URL)).text()
  assert.ok(html.includes('@vite/client'), 'visual verification uses the hot-reload admin')
  browser = await launchBrowser()
  for (const { name, width } of cases) {
    const fixture = createCommsFixtures()
    let revision = 'first-publication'
    const context = await browser.newContext({
      hasTouch: name === 'phone', viewport: { height: 844, width },
    })
    let page
    const errors = []
    try {
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'announcement-strip-e2e-token')
        class QuietWebSocket extends EventTarget {
          static OPEN = 1
          readyState = 1
          close() {}
          send() {}
        }
        window.WebSocket = QuietWebSocket
      })
      if (name === 'windows' || name === 'linux') await installShell(context, 'desktop-app')
      if (['windows', 'linux', 'macos'].includes(name)) {
        await context.addInitScript((platform) => {
          window.__nessieDesktopPlatform = platform
        }, name)
      }
      await context.route('**/api/**', (route, request) => {
        if (new URL(request.url()).pathname === '/api/announcements/banner') {
          return route.fulfill({
            body: JSON.stringify({ data: {
              active: true, linkUrl: '/comms/accounts', revision, text: 'Scheduled maintenance',
            } }),
            contentType: 'application/json',
          })
        }
        return fixture.respond(route, request)
      })
      page = await context.newPage()
      page.setDefaultTimeout(20_000)
      page.setDefaultNavigationTimeout(120_000)
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${ADMIN_URL}/comms/inbox`, { waitUntil: 'domcontentloaded' })
      const strip = page.getByRole('region', { name: 'Announcement', exact: true })
      const dismiss = page.getByRole('button', { name: 'Dismiss announcement' })
      await strip.waitFor()
      await page.getByText('Casey Morgan').first().waitFor()
      await page.screenshot({ path: join(shots, `${name}-visible.png`) })
      assert.equal(await dismiss.evaluate((button) => {
        const bounds = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(
          bounds.x + bounds.width / 2, bounds.y + bounds.height / 2,
        ))
      }), true, `${name}: the X receives pointer events`)
      if (name !== 'phone') {
        const topbar = await page.locator('.admin-topbar').boundingBox()
        const banner = await strip.boundingBox()
        assert.ok(banner.y >= topbar.y + topbar.height,
          `${name}: the strip is below the title bar`)
      }
      if (name === 'phone') await dismiss.tap()
      else await dismiss.click()
      await strip.waitFor({ state: 'detached' })
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), dismissedKey), revision)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('Casey Morgan').first().waitFor()
      assert.equal(await strip.count(), 0, `${name}: dismissal survives reload`)
      await page.screenshot({ path: join(shots, `${name}-dismissed.png`) })

      revision = 'second-publication'
      await page.reload({ waitUntil: 'domcontentloaded' })
      await strip.waitFor()
      await strip.getByRole('link', { name: 'Scheduled maintenance' }).click()
      await page.waitForURL('**/comms/accounts')
      await dismiss.focus()
      await page.keyboard.press('Enter')
      await strip.waitFor({ state: 'detached' })
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), dismissedKey), revision)
      assert.deepEqual(errors, [], `${name}: no uncaught browser errors`)
      console.log(`announcement strip: ${name} pointer, reload, revision, link and keyboard passed`)
    } catch (error) {
      console.error(`${name}:`, errors, await page?.locator('body').innerText())
      await page?.screenshot({ path: join(shots, `${name}-failure.png`) })
      throw error
    } finally {
      await context.close()
    }
  }
  console.log(`Screenshots: ${shots}`)
} finally {
  await browser?.close()
  await stopProcess(admin)
}
