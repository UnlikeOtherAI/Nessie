// The hosting-region badge, as a visitor meets it: who sees which region, how
// it opens and closes with a mouse, a finger and a keyboard, and that its
// words stay inside the disc and the disc inside the page — in English, in
// the longest translations, and right to left. Local and headless; never CI.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '../..')
const port = Number(process.env.WEB_E2E_PORT ?? 5498)
const origin = `http://127.0.0.1:${port}`
const shots = process.env.REGION_SCREENSHOTS ? resolve(root, process.env.REGION_SCREENSHOTS) : undefined
const server = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'),
  '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: resolve(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, VITE_NESSIE_API_ORIGIN: 'https://api.example.test' },
})
let log = ''
server.stdout.on('data', (chunk) => { log += chunk })
server.stderr.on('data', (chunk) => { log += chunk })
let browser
const errors = []
try {
  let ready = false
  for (let attempt = 0; attempt < 120 && !ready; attempt += 1) {
    if (server.exitCode !== null) throw new Error(log)
    try {
      const response = await fetch(origin)
      ready = response.ok && (await response.text()).includes('/@vite/client')
    } catch { /* Wait for this worktree's server. */ }
    if (!ready) await new Promise((done) => setTimeout(done, 250))
  }
  assert.ok(ready, `Vite did not start: ${log}`)
  if (shots) await mkdir(shots, { recursive: true })
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })

  /** A visitor the API places in `country` (and in the EU or not), reading `path`. */
  const visit = async ({ country = null, region = 'world', path = '/', width = 1280, fail = false }) => {
    const phone = width < 600
    const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 },
      reducedMotion: 'reduce', hasTouch: phone, locale: 'en-GB' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie-cookie-consent', JSON.stringify({ analytics: false }))
      // The address names the language under test; the country must not move it.
      localStorage.setItem('nessie.web.locale', 'en-gb')
    })
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      // Vite's bare template lacks the direction the prerender writes.
      if (url.origin === origin && url.pathname === '/ar' && route.request().resourceType() === 'document') {
        const response = await route.fetch()
        return route.fulfill({ response,
          body: (await response.text()).replace(/<html\b[^>]*>/, '<html lang="ar" dir="rtl">') })
      }
      if (url.origin === origin) return route.continue()
      if (route.request().resourceType() === 'script') {
        return route.fulfill({ contentType: 'application/javascript', body: '' })
      }
      if (url.pathname === '/api/v1/identity/homepage-region') {
        return route.fulfill({ status: fail ? 503 : 200, json: { data: { country, region } } })
      }
      return route.fulfill({ status: 200, json: { data: { teams: [] } } })
    })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}${path}`)
    await page.locator('.n-header').waitFor()
    await page.evaluate(() => document.fonts.ready)
    return { context, page }
  }
  const trigger = (page) => page.locator('.n-region-trigger')
  const expanded = (page) => trigger(page).getAttribute('aria-expanded')
  const capture = async (page, name) => {
    if (shots) await page.screenshot({ path: resolve(shots, `${name}.png`), animations: 'disabled' })
  }

  /** Open: every line of the words lies inside the disc, and the disc adds no sideways scroll. */
  const assertFits = async (page, name) => {
    const fit = await page.evaluate(() => {
      const holder = document.querySelector('.n-region')
      const radius = parseFloat(holder.style.getPropertyValue('--n-region-r'))
      const rtl = document.documentElement.dir === 'rtl'
      const corner = { x: rtl ? 0 : document.documentElement.clientWidth, y: holder.getBoundingClientRect().top }
      let reach = 0
      const walker = document.createTreeWalker(document.querySelector('.n-region-text'), NodeFilter.SHOW_TEXT)
      const range = document.createRange()
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        range.selectNodeContents(node)
        for (const box of range.getClientRects()) {
          const far = rtl ? box.right : box.left
          reach = Math.max(reach, Math.hypot(far - corner.x, box.bottom - corner.y))
          if (box.left < 0 || box.right > document.documentElement.clientWidth) reach = Infinity
        }
      }
      return { radius, reach }
    })
    assert.ok(fit.reach <= fit.radius, `${name}: the words reach ${fit.reach}px in a ${fit.radius}px disc`)
  }
  const pageWidth = (page) => page.evaluate(() => document.documentElement.scrollWidth)

  // Who sees what.
  for (const [name, visitor, label, points, link] of [
    ['EU', { country: 'IE', region: 'eu' }, 'Based in the EU', 3, 1],
    ['UK', { country: 'GB' }, 'Hosted in the UK', 2, 0],
    ['US', { country: 'US' }, 'Hosted in the US', 2, 0],
  ]) {
    const { context, page } = await visit(visitor)
    await trigger(page).waitFor()
    assert.equal((await trigger(page).innerText()).trim(), label)
    assert.equal(await expanded(page), 'false')
    assert.equal(await page.locator('.n-region-text').isVisible(), false, `${name}: closed hides the words`)
    const before = await pageWidth(page)
    await capture(page, `${name}-closed`)
    await page.locator('.n-region-flag').hover()
    assert.equal(await expanded(page), 'true', `${name}: hover opens`)
    await page.getByText('What does it mean for you and your business?').waitFor()
    assert.equal(await page.locator('.n-region-point').count(), points)
    assert.equal(await page.locator('.n-region-more a').count(), link)
    assert.equal(await pageWidth(page), before, `${name}: opening adds no sideways scroll`)
    await assertFits(page, name)
    await capture(page, `${name}-open`)
    // A click while hovering must not close it; leaving does.
    await page.locator('.n-region-flag').click()
    assert.equal(await expanded(page), 'true')
    await page.locator('.n-region-title').click()
    assert.equal(await expanded(page), 'true', `${name}: a press on its own words keeps it open`)
    await page.mouse.move(120, 600)
    assert.equal(await expanded(page), 'false', `${name}: leaving closes`)
    await context.close()
    console.log(`${name} visitor: badge, hover, fit and leave passed`)
  }
  for (const [name, visitor, path] of [
    ['rest of the world', { country: 'JP' }, '/'],
    ['failed lookup', { fail: true }, '/'],
    ['another page', { country: 'IE', region: 'eu' }, '/pricing-does-not-exist'],
    ['a docs page', { country: 'IE', region: 'eu' }, '/eu'],
  ]) {
    const { context, page } = await visit({ ...visitor, path })
    await page.waitForTimeout(400)
    assert.equal(await page.locator('.n-region').count(), 0, name)
    await context.close()
    console.log(`${name}: no badge`)
  }

  // Keyboard.
  const keys = await visit({ country: 'IE', region: 'eu' })
  await trigger(keys.page).focus()
  await keys.page.keyboard.press('Enter')
  assert.equal(await expanded(keys.page), 'true')
  await keys.page.keyboard.press('Tab')
  assert.equal(await keys.page.evaluate(() => document.activeElement?.closest('.n-region-more') !== null), true)
  await keys.page.keyboard.press('Escape')
  assert.equal(await expanded(keys.page), 'false')
  assert.equal(await keys.page.evaluate(() => document.activeElement?.className), 'n-region-trigger')
  await keys.context.close()
  console.log('keyboard: Enter, Tab to the link, Escape passed')

  // A finger, on a phone, in the languages most likely to break the shape.
  for (const [name, path, visitor] of [
    ['English', '/', { country: 'IE', region: 'eu' }],
    ['German', '/de', { country: 'DE', region: 'eu' }],
    ['Greek', '/el', { country: 'GR', region: 'eu' }],
    ['Irish, UK', '/ga', { country: 'GB' }],
    ['Arabic', '/ar', { country: 'FR', region: 'eu' }],
  ]) {
    const { context, page } = await visit({ ...visitor, path, width: 390 })
    await trigger(page).waitFor()
    const label = await page.locator('.n-region-label').boundingBox()
    const kicker = await page.locator('.n-hero .n-kicker').first().boundingBox()
    assert.ok(label.x >= 0 && label.x + label.width <= 390, `${name}: the label fits the phone`)
    assert.ok(label.y + label.height <= kicker.y, `${name}: the label clears the hero's first line`)
    const before = await pageWidth(page)
    await page.locator('.n-region-flag').tap()
    assert.equal(await expanded(page), 'true', `${name}: a tap opens`)
    assert.equal(await page.locator('.n-region-close').isVisible(), true)
    assert.equal(await pageWidth(page), before, `${name}: opening adds no sideways scroll`)
    await assertFits(page, name)
    if (path === '/ar') {
      const flag = await page.locator('.n-region-flag').boundingBox()
      assert.ok(flag.x < 1, 'Arabic: the badge sits in the left corner')
    }
    await capture(page, `phone-${name.replaceAll(/\W+/g, '-').toLowerCase()}-open`)
    await page.locator('.n-region-title').tap()
    assert.equal(await expanded(page), 'true', `${name}: a tap on its own words keeps it open`)
    // Bare header, between the brand and the menus: outside the badge, and no link.
    await page.touchscreen.tap(195, 8)
    assert.equal(await expanded(page), 'false', `${name}: a tap outside closes`)
    await page.locator('.n-region-flag').tap()
    await page.locator('.n-region-flag').tap()
    assert.equal(await expanded(page), 'false', `${name}: a second tap closes`)
    await context.close()
    console.log(`phone, ${name}: tap, fit and close passed`)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  server.kill()
}
