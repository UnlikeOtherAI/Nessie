// One browser context for the Facebook & Instagram walk: the real admin
// router and components against the Clients fixture, a fixed clock so every
// reply window reads the same, Facebook's sign-in page stubbed, and every
// failure a step did not ask for collected.
import { join } from 'node:path'

import { createCommsFixtures } from './fixtures.mjs'
import { META_NOW } from './meta-fixtures.mjs'
import { adminUrl } from '../connected-mail/servers.mjs'

export const assert = (value, message) => { if (!value) throw new Error(message) }

const LANGUAGE_OF_LOCALE = { 'en-GB': 'en-GB', de: 'de', cs: 'cs' }

export const createHarness = async (browser, {
  height, locale = 'en-GB', shots, viewport, width,
}) => {
  const fixture = createCommsFixtures({ meta: true })
  const context = await browser.newContext({
    deviceScaleFactor: 1,
    locale,
    timezoneId: 'Europe/London',
    viewport: { height, width },
  })
  // Every window and countdown is measured from the same instant as the fixture.
  await context.clock.setFixedTime(new Date(META_NOW))
  await context.addInitScript((language) => {
    localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    localStorage.setItem('nessie.language', language)
    class QuietWebSocket extends EventTarget {
      static OPEN = 1
      readyState = 1
      close() {}
      send() {}
    }
    window.WebSocket = QuietWebSocket
  }, LANGUAGE_OF_LOCALE[locale])
  await context.route('**/api/**', (route, request) => fixture.respond(route, request))
  // Facebook's own dialog is never reached: the suite checks that the admin
  // left for it, with the address the connect start returned.
  await context.route('https://www.facebook.com/**', (route) => route.fulfill({
    body: '<!doctype html><title>Facebook</title><h1>Facebook sign-in</h1>', contentType: 'text/html',
  }))
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  page.setDefaultNavigationTimeout(60_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error}`))
  page.on('requestfailed', (request) => {
    // A request cut short by leaving the page (for Facebook, or a reload) is
    // a cancellation, not a failure.
    if (request.failure()?.errorText === 'net::ERR_ABORTED') return
    errors.push(`requestfailed: ${request.url()}: ${request.failure()?.errorText}`)
  })
  page.on('response', (response) => {
    if (response.status() < 400) return
    if (response.headers()['x-e2e-provoked'] === '1') return
    errors.push(`${response.status()} ${response.url()}`)
  })

  const suffix = locale === 'en-GB' ? '' : `-${locale}`

  const settle = async () => {
    await page.evaluate(() => document.fonts.ready)
    // The stack's slide and the overlay's rise are 300ms and under.
    await page.waitForTimeout(450)
  }

  const harness = {
    context, errors, fixture, locale, page, viewport,
    // A fresh Vite server compiles on the first load, and this machine is
    // shared: a navigation gets two minutes before it counts as a failure.
    goto: async (path) => {
      await page.goto(`${adminUrl}${path}`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
    },
    reload: async () => {
      await page.reload({ timeout: 120_000, waitUntil: 'domcontentloaded' })
    },
    /** `scrollTo` brings a section below an inner scroller's fold into the picture. */
    shot: async (screen, state, { scrollTo } = {}) => {
      if (scrollTo) await scrollTo.evaluate((element) => element.scrollIntoView({ block: 'start' }))
      await settle()
      await harness.noOverflow(`${screen}-${state}`)
      await page.screenshot({ path: join(shots, `${viewport}-${screen}-${state}${suffix}.png`), fullPage: true })
    },
    /** No horizontal page scroll, and no scroller that scrolls sideways. */
    noOverflow: async (where) => {
      if (width > 800) return
      const offender = await page.evaluate(() => {
        if (document.documentElement.scrollWidth > window.innerWidth + 1) return 'the document'
        for (const element of document.querySelectorAll('main *, .admin-overlay-root *')) {
          const style = getComputedStyle(element)
          if (style.visibility === 'hidden' || element.closest('[hidden], [inert]')) continue
          if ((style.overflowX === 'auto' || style.overflowX === 'scroll')
            && element.scrollWidth > element.clientWidth + 1) {
            return `${element.tagName.toLowerCase()}.${String(element.className).slice(0, 80)}`
          }
        }
        return null
      })
      assert(!offender, `${viewport} ${where}: horizontal overflow in ${offender}`)
    },
    /** The JSON bodies the admin posted to a path, oldest first. */
    posted: (method, pathEnd) => fixture.calls
      .filter((call) => call.method === method && call.pathname.endsWith(pathEnd))
      .map((call) => (call.body ? JSON.parse(call.body) : null)),
    close: async () => {
      assert(errors.length === 0, `${viewport}${suffix} browser errors:\n${errors.join('\n')}`)
      assert(fixture.shell.unhandled.length === 0,
        `${viewport}${suffix} unexpected shell requests: ${JSON.stringify(fixture.shell.unhandled)}`)
      await context.close()
    },
  }
  return harness
}
