import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { createMailFixtures } from './fixtures.mjs'
import { adminUrl as localUrl, startAdmin, warmAdmin } from './servers.mjs'

const artifacts = resolve(process.env.NESSIE_MAIL_LAYOUT_ARTIFACTS_DIR || 'e2e/screenshots/mail-layout')
await mkdir(artifacts, { recursive: true })
const remoteUrl = process.env.NESSIE_MAIL_LAYOUT_REMOTE_URL
const adminUrl = remoteUrl || localUrl
const server = remoteUrl ? null : await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { executablePath: process.env.CHROMIUM_PATH || undefined, headless: true }))
const widthOf = (list) => list.evaluate((node) => node.getBoundingClientRect().width)
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 2, `${actual} should equal ${expected}`)

try {
  if (!remoteUrl) await warmAdmin(browser, '/mail')
  const platforms = process.env.NESSIE_MAIL_LAYOUT_PLATFORMS?.split(',') || ['desktop', 'android', 'ios', 'tablet']
  for (const platform of platforms) {
    const touch = platform !== 'desktop'
    const tablet = platform === 'tablet'
    const context = await browser.newContext({
      hasTouch: touch, locale: 'en-GB', viewport: { height: 900, width: touch && !tablet ? 390 : 1440 },
    })
    await context.addInitScript((nativePlatform) => {
      localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
      class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; send() {} close() {} }
      window.WebSocket = QuietWebSocket
      if (nativePlatform !== 'desktop') {
        window.__nessieNativeShell = nativePlatform === 'tablet'
          ? { formFactor: 'ipad', platform: 'ios' }
          : { formFactor: 'phone', platform: nativePlatform }
        window.ReactNativeWebView = { postMessage() {} }
      }
    }, platform)
    const fixture = createMailFixtures()
    await context.route('**/api/**', (route, request) => fixture.respond(route, request))
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${adminUrl}/mail/gmail/gmail-1`)
    const list = page.getByTestId('connected-mail-thread-list')
    await list.getByRole('listbox').waitFor()
    const handle = page.getByRole('separator', { name: 'Resize the email list' })
    if (!touch || tablet) {
      await handle.waitFor()
      const original = await widthOf(list)
      const box = await handle.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.waitForTimeout(250)
      assert.equal(await handle.locator('.column-resize-handle').evaluate((node) => getComputedStyle(node).opacity), '1')
      await page.screenshot({ path: resolve(artifacts, `${platform}-resize-pill.png`) })
      if (tablet) {
        const session = await context.newCDPSession(page)
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: point.x + 90 }] })
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await session.detach()
      } else {
        await page.mouse.down()
        await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, { steps: 8 })
        await page.mouse.up()
      }
      await page.waitForTimeout(100)
      const resized = await widthOf(list)
      closeTo(resized, original + 90)
      closeTo(await page.evaluate(() => JSON.parse(localStorage.getItem('nessie.mail.listWidth'))), resized)
      await page.reload()
      await list.getByRole('listbox').waitFor()
      closeTo(await widthOf(list), resized)
      await handle.press('ArrowRight')
      closeTo(await widthOf(list), resized + 16)
      const saved = await widthOf(list)
      await page.setViewportSize({ height: 900, width: 820 })
      await page.waitForTimeout(200)
      assert.ok(await widthOf(list) < saved, 'a narrow allocation should clamp the displayed list')
      await page.setViewportSize({ height: 900, width: 1440 })
      await page.waitForTimeout(200)
      closeTo(await widthOf(list), saved)
      await page.goto(`${adminUrl}/mail/mailbox/mailbox-1`)
      await list.getByRole('listbox').waitFor()
      closeTo(await widthOf(list), saved)
      await page.screenshot({ path: resolve(artifacts, `${platform}-persisted.png`) })
    } else {
      assert.equal(await handle.count(), 0, 'a phone has no adjacent column to resize')
      closeTo(await widthOf(list), 390)
      await page.screenshot({ path: resolve(artifacts, `${platform}-mail.png`) })
    }

    // The component fixture supplies every menu through the production renderer.
    // Bound its existing columns to make each one scroll on this viewport.
    await page.goto(`${adminUrl}/e2e/sidebar-menu-component/index.html`)
    const menus = page.locator('[data-sidebar-menu]')
    await menus.first().waitFor()
    for (const menu of await menus.all()) {
      await menu.evaluate((node) => { node.style.height = '160px'; node.style.flex = 'none' })
      await page.waitForTimeout(1750)
      assert.equal(await menu.getAttribute('data-scrollbar-visible'), 'false')
      const hidden = await menu.evaluate((node) => getComputedStyle(node).getPropertyValue('--menu-scrollbar-thumb').trim())
      assert.equal(hidden, 'transparent', 'the idle thumb is transparent, including when hovered')
      const before = await menu.evaluate((node) => node.clientWidth)
      await menu.dispatchEvent('pointerdown', { pointerType: touch ? 'touch' : 'mouse' })
      assert.equal(await menu.getAttribute('data-scrollbar-visible'), 'true')
      await menu.evaluate((node) => { node.scrollTop += 60 })
      await page.waitForTimeout(100)
      assert.equal(await menu.getAttribute('data-scrollbar-visible'), 'true')
      closeTo(await menu.evaluate((node) => node.clientWidth), before)
      await page.waitForTimeout(1750)
      assert.equal(await menu.getAttribute('data-scrollbar-visible'), 'false')
    }
    await page.screenshot({ path: resolve(artifacts, `${platform}-menus-idle.png`) })
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`mail layout and all sidebar scrollbars: ${platform} passed`)
  }
  console.log(`Screenshots: ${artifacts}`)
} finally {
  await browser.close()
  await server?.stop()
}
