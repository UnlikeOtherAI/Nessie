import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// The installed site agent puts Help in the shared shell rail. Models and
// levels must still give its own list of every model a bounded touch scroller.
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, locale: 'en-GB',
    viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=plan&tab=models&help=0&globalRail=1`, { timeout: 120_000 })
  await page.waitForTimeout(2000)
  if (errors.length) throw new Error(`AI models fixture failed: ${errors.join('; ')}`)
  const body = page.locator('.admin-page-body')
  await body.waitFor({ timeout: 60_000 })
  const before = await body.evaluate((element) => ({ height: element.clientHeight, content: element.scrollHeight }))
  const cdp = await context.newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 650 }] })
  for (const y of [600, 550, 500, 450, 400, 350]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y }] })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(500)
  const touchTop = await body.evaluate((element) => element.scrollTop)
  const screenshot = resolve(REPO_ROOT, 'e2e/screenshots/models-home',
    process.env.MODELS_SCROLL_SCREENSHOT || 'global-rail-after-scroll-390.png')
  await mkdir(resolve(REPO_ROOT, 'e2e/screenshots/models-home'), { recursive: true })
  await page.screenshot({ animations: 'disabled', path: screenshot })
  assert.deepEqual(errors, [])
  assert.ok(before.content > before.height + 480, `the catalogue must exceed its ${before.height}px viewport`)
  assert.ok(touchTop > 200, `a phone swipe must scroll the catalogue (scrollTop=${touchTop}, clientHeight=${before.height}, scrollHeight=${before.content})`)
  console.log(`AI models touch scroll reached ${touchTop}px; screenshot: ${screenshot}`)
  await context.close()
} finally {
  await browser.close()
  await stopProcess(admin)
}
