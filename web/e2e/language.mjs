import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '../..')
const port = Number(process.env.WEB_E2E_PORT ?? 5496)
const origin = `http://127.0.0.1:${port}`
const before = process.env.LANGUAGE_CAPTURE_BEFORE === '1'
const shots = process.env.LANGUAGE_SCREENSHOTS ? resolve(root, process.env.LANGUAGE_SCREENSHOTS) : undefined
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
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (server.exitCode !== null) throw new Error(log)
    try {
      const response = await fetch(origin)
      ready = response.ok && (await response.text()).includes('/@vite/client')
      if (ready) break
    } catch { /* Wait for this worktree's server. */ }
    await new Promise((done) => setTimeout(done, 250))
  }
  assert.ok(ready, `Vite did not start: ${log}`)
  if (shots) await mkdir(shots, { recursive: true })
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
  const contextFor = async ({ width = 1280, country = 'FR', stored, fail = false,
    blockedStorage = false, failedWrites = false, failedReads = false, delay = 0, languages = ['en-GB'] } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 },
      reducedMotion: 'reduce', locale: languages[0] })
    await context.addCookies([{ name: 'nessie-cookie-consent',
      value: encodeURIComponent(JSON.stringify({ analytics: false })), url: origin }])
    await context.addInitScript(({ stored, blockedStorage, failedWrites, failedReads, languages }) => {
      localStorage.setItem('nessie-cookie-consent', JSON.stringify({ analytics: false }))
      if (stored) localStorage.setItem('nessie.web.locale', stored)
      Object.defineProperty(navigator, 'languages', { value: languages })
      if (blockedStorage) {
        Storage.prototype.getItem = () => { throw new Error('Storage blocked') }
        Storage.prototype.setItem = () => { throw new Error('Storage blocked') }
      }
      if (failedWrites) Storage.prototype.setItem = () => { throw new Error('Storage full') }
      if (failedReads) Storage.prototype.getItem = () => { throw new Error('Storage unreadable') }
    }, { stored, blockedStorage, failedWrites, failedReads, languages })
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      // Vite's bare template lacks the locale attributes emitted by prerender.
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
        if (delay) await new Promise((done) => setTimeout(done, delay))
        return route.fulfill({ status: fail ? 503 : 200,
          json: { data: { country, region: 'eu' } } })
      }
      return route.fulfill({ status: 200, json: { data: { teams: [] } } })
    })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    return { context, page }
  }
  const capture = async (page, name) => {
    await page.evaluate(async () => {
      await Promise.all([400, 500, 600, 700].map((weight) => document.fonts.load(`${weight} 16px "Geist Variable"`)))
      await document.fonts.ready
    })
    const viewport = page.viewportSize()
    const clip = name.endsWith('-header') ? { x: 0, y: 0, width: viewport.width, height: 112 }
      : name.endsWith('-menu') ? { x: 0, y: 0, width: viewport.width, height: 520 } : undefined
    if (shots) await page.screenshot({ path: resolve(shots, `${before ? 'before' : 'after'}-${name}.jpg`),
      type: 'jpeg', quality: 85, animations: 'disabled', clip })
  }
  for (const width of [1280, 390]) {
    const { context, page } = await contextFor({ width, country: 'US' })
    await page.goto(`${origin}/en-us`)
    const trigger = page.locator('.n-lang-trigger')
    await trigger.waitFor()
    if (!before) {
      assert.equal((await trigger.innerText()).trim(), '🇺🇸')
      const box = await trigger.boundingBox()
      assert.ok(box.width >= 44 && box.height >= 44)
      assert.ok(await trigger.getAttribute('aria-label'))
    }
    await capture(page, `${width}-header`)
    await trigger.click()
    await page.getByRole('combobox').waitFor()
    if (!before) {
      const panel = await page.locator('.n-lang-panel').boundingBox()
      assert.ok(panel.x >= 0 && panel.x + panel.width <= width, 'Language names and flags fit the viewport')
    }
    assert.equal(await page.getByRole('option').count(), 41)
    assert.equal(await page.getByRole('option').first().locator('.n-flag').count(), 1)
    await capture(page, `${width}-menu`)
    await page.getByRole('combobox').fill('cestina')
    assert.equal(await page.getByRole('option').count(), 1)
    await page.getByRole('combobox').press('Enter')
    await page.waitForURL(`${origin}/cs`)
    await page.locator('.n-lang-trigger').waitFor()
    assert.equal(await page.evaluate(() => localStorage.getItem('nessie.web.locale')), 'cs')
    if (!before) {
      await page.goto(origin)
      await page.waitForURL(`${origin}/cs`)
    }
    await context.close()

    const arrival = await contextFor({ width })
    await arrival.page.goto(origin)
    if (before) await arrival.page.getByRole('dialog').waitFor()
    else {
      await arrival.page.waitForURL(`${origin}/fr`)
      await arrival.page.locator('.n-lang-trigger').waitFor()
      assert.equal(await arrival.page.locator('.n-offer').count(), 0)
    }
    await capture(arrival.page, `${width}-arrival`)
    await arrival.context.close()
    const arabic = await contextFor({ width, country: 'SA', languages: ['ar'] })
    await arabic.page.goto(`${origin}/ar`)
    await arabic.page.locator('.n-lang-trigger').click()
    await arabic.page.getByRole('combobox').waitFor()
    if (!before) {
      const row = arabic.page.getByRole('option').first()
      const flag = await row.locator('.n-flag').boundingBox()
      const label = await row.locator('.n-lang-name').boundingBox()
      assert.ok(flag.x < label.x, 'Flags stay to the left of language names on RTL pages')
      const panel = await arabic.page.locator('.n-lang-panel').boundingBox()
      assert.ok(panel.x >= 0 && panel.x + panel.width <= width)
    }
    await capture(arabic.page, `${width}-ar-menu`)
    await arabic.context.close()
    console.log(`${width}px: header, menu, manual choice and French arrival passed`)
  }
  if (!before) {
    for (const [name, options, path, expected] of [
      ['unsupported country', { country: 'XX' }, '/', '/'],
      ['lookup failure', { fail: true }, '/', '/'],
      ['explicit language link', {}, '/de', '/de'],
      ['blocked storage', { blockedStorage: true }, '/', '/fr'],
      ['multilingual country', { country: 'CH', languages: ['it-IT', 'de-DE'] }, '/', '/it'],
      ['stored British English', { stored: 'en-gb' }, '/', '/'],
      ['invalid stored locale', { stored: 'invalid' }, '/', '/fr'],
      ['translated deep link', {}, '/sales?source=test#details', '/fr/ventes?source=test#details'],
      ['unknown page', {}, '/missing-page', '/missing-page'],
    ]) {
      const { context, page } = await contextFor(options)
      await page.goto(`${origin}${path}`)
      await page.waitForURL(`${origin}${expected}`)
      await page.locator('.n-lang-trigger').waitFor()
      // Include enough time for a late lookup to reveal an unwanted redirect.
      await page.waitForTimeout(300)
      assert.equal(decodeURI(page.url()), `${origin}${expected}`, name)
      assert.equal(await page.locator('.n-offer').count(), 0)
      await context.close()
      console.log(`${name}: passed`)
    }
    const { context, page } = await contextFor({ delay: 1500 })
    await page.goto(origin)
    await page.locator('.n-lang-trigger').click()
    await page.getByRole('option', { selected: true }).click()
    await page.waitForTimeout(1800)
    assert.equal(page.url(), `${origin}/`)
    assert.equal(await page.evaluate(() => localStorage.getItem('nessie.web.locale')), 'en-gb')
    await context.close()
    console.log('manual choice during lookup: passed')
    for (const options of [{ blockedStorage: true }, { failedWrites: true, stored: 'fr' }, { failedReads: true }]) {
      const { context, page } = await contextFor(options)
      await page.goto(`${origin}/fr?source=test#details`)
      await page.locator('.n-lang-trigger').click()
      await page.getByRole('combobox').fill('en-gb')
      await page.getByRole('combobox').press('Enter')
      const expected = `${origin}/?source=test&nessie-language=en-gb#details`
      await page.waitForURL(expected)
      await page.locator('.n-lang-trigger').waitFor()
      await page.reload()
      await page.locator('.n-lang-trigger').waitFor()
      await page.waitForTimeout(300)
      assert.equal(page.url(), expected)
      assert.equal((await page.locator('.n-lang-trigger').innerText()).trim(), '🇬🇧')
      await context.close()
    }
    const unavailable = await contextFor({ blockedStorage: true, delay: 1500 })
    await unavailable.page.goto(origin)
    await unavailable.page.locator('.n-lang-trigger').click()
    await unavailable.page.getByRole('option', { selected: true }).click()
    await unavailable.page.waitForURL(`${origin}/?nessie-language=en-gb`)
    await unavailable.page.locator('.n-lang-trigger').waitFor()
    await unavailable.page.waitForTimeout(1800)
    assert.equal(unavailable.page.url(), `${origin}/?nessie-language=en-gb`)
    await unavailable.context.close()
    console.log('manual British English with blocked storage or failed writes, reload and pending lookup: passed')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  server.kill()
}
