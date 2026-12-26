// What every part of the Calendar's planning journey shares: a page signed in
// as somebody at a width and in a language, the page's own words, screenshots
// outside the checkout, and the two things every screen must hold: no sideways
// scroll of the page, and controls big enough to press on a phone.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ADMIN_ROOT, ADMIN_URL } from '../navigation/lib/config.mjs'
import { ZONE } from './seed.mjs'

export const catalog = (locale, namespace) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, `${namespace}.json`), 'utf8'))
export const en = catalog('en-GB', 'calendarPlan')
/** The page's words with their values filled in, as the page says them. */
export const say = (text, values = {}) => Object.entries(values)
  .reduce((said, [key, value]) => said.replaceAll(`{{${key}}}`, String(value)), text)

const HEIGHT = { 390: 844, 820: 1180, 1280: 800 }
export const browserKit = (browser, evidence, problems) => {
  const open = async ({ width, token, language = 'en-GB', theme = 'daylight', zone = ZONE }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width < 1000, locale: language, timezoneId: zone,
      viewport: { width, height: HEIGHT[width] },
    })
    await context.addInitScript((value) => {
      localStorage.setItem('nessie.admin.token', value)
      // Help opens beside the page on a first wide visit; these visits have already closed it.
      localStorage.setItem('nessie.help.rail', '{"open":false}')
    }, token)
    await context.route('**/api/auth/me', async (route) => {
      try {
        const response = await route.fetch()
        const json = await response.json()
        if (json?.data?.user) json.data.user.preferences = { ...json.data.user.preferences, language, theme }
        await route.fulfill({ json, response })
      } catch (error) {
        if (!/disposed|closed/u.test(String(error))) throw error
      }
    })
    const page = await context.newPage()
    page.setDefaultTimeout(60_000)
    page.setDefaultNavigationTimeout(180_000)
    page.on('pageerror', (error) => problems.push(`${page.url()}: ${error}`))
    page.on('response', (response) => {
      // A local install has no billing service, and says so.
      if (response.status() < 500 || response.url().includes('/api/v1/billing-platform/')) return
      if (response.url().includes('/api/')) problems.push(`${response.status()} ${response.url()}`)
    })
    const close = async () => {
      await context.unrouteAll({ behavior: 'ignoreErrors' })
      await context.close()
    }
    return { close, context, page }
  }
  const goto = async (page, path) => {
    await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-route-loading]').first().waitFor({ state: 'detached' }).catch(() => {})
  }
  const still = async (page) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(350)
  }
  const shot = async (page, name, fullPage = false) => {
    await still(page)
    await page.screenshot({ fullPage, path: resolve(evidence, `${name}.png`) })
  }
  /** The page keeps to the window's width; only its own grids scroll sideways, inside themselves. */
  const fits = async (page, what) => {
    const wide = await page.evaluate(() => Math.max(document.documentElement.scrollWidth - window.innerWidth,
      ...[...document.querySelectorAll('.cal, .cal-toolbar, .cal > *')].map((part) => part.getBoundingClientRect().right - window.innerWidth)))
    assert.ok(wide <= 1, `${what}: the page is ${wide}px wider than the screen`)
  }
  /** Every control a finger uses is at least 44 px high, itself or with what surrounds it. */
  const pressable = async (page, scope, what) => {
    const small = await page.locator(scope).evaluateAll((roots) => roots.flatMap((root) =>
      [...root.querySelectorAll('button, a[href], select, input:not([type="checkbox"]):not([type="radio"])')]
        .filter((item) => item.getClientRects().length > 0 && !item.closest('[aria-hidden="true"], [inert]'))
        .map((item) => ({ item, box: item.getBoundingClientRect() }))
        .filter(({ item, box }) => {
          const around = getComputedStyle(item, '::after')
          const grown = around.position === 'absolute' ? Number.parseFloat(around.height) || 0 : 0
          return Math.max(box.height, grown) < 43.5
        })
        .map(({ item, box }) => `${Math.round(box.width)}×${Math.round(box.height)} ${item.className} “${(item.getAttribute('aria-label') ?? item.textContent).trim().slice(0, 40)}”`)))
    assert.deepEqual(small, [], `${what}: too small to press`)
  }
  return { fits, goto, open, pressable, shot, still }
}

/** The page's own tools for an assistant (WebMCP), called through the registry the app publishes them in. */
export const pageTools = async (page, repoRoot) => {
  // The dev server serves the registry module at its file address, so this import is the app's own instance.
  const module = `/@fs/${repoRoot.split(/[\\/]/u).join('/').replace(/^\//u, '')}/packages/site-agent-browser/src/capability-registry.ts`
  const names = await page.evaluate(async (address) => {
    const registry = await import(/* @vite-ignore */ address)
    const tools = () => Object.fromEntries(registry.siteAgentCapabilities(document)
      .flatMap((owner) => owner.definitions.map((definition) => [definition.name, definition])))
    window.__calendarTool = (name, input = {}) =>
      tools()[name].execute(input, { signal: new AbortController().signal })
    return Object.keys(tools()).filter((name) => name.startsWith('calendar_')).sort()
  }, module)
  const run = (name, input) => page.evaluate(([tool, value]) => window.__calendarTool(tool, value), [name, input])
  return { names, run }
}

/** Wait for something the server stores, which a press on the page changes a moment later. */
export const until = async (what, read, wanted = (value) => Boolean(value)) => {
  let last
  for (let attempt = 0; attempt < 80; attempt += 1) {
    last = await read()
    if (wanted(last)) return last
    await new Promise((done) => { setTimeout(done, 150) })
  }
  throw new Error(`${what} never happened; it is still ${JSON.stringify(last)}`)
}
/** Drag with the mouse, in steps small enough for the page to follow. */
export const drag = async (page, from, to) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 6, from.y + 6, { steps: 3 })
  await page.mouse.move(to.x, to.y, { steps: 14 })
  await page.waitForTimeout(120)
  await page.mouse.up()
}
export const centre = async (locator) => {
  await locator.scrollIntoViewIfNeeded()
  const box = await locator.boundingBox()
  return { x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, 14), box }
}
