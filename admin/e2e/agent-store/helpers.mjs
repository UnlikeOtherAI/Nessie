import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

export const SCREENSHOTS = resolve(REPO_ROOT, 'e2e/screenshots/agent-store')

export const VIEWPORTS = [
  { height: 900, name: 'desktop', width: 1280 },
  { hasTouch: true, height: 844, name: 'phone', width: 390 },
]

export const prepare = () => mkdir(SCREENSHOTS, { recursive: true })

/** A browser context at one viewport, in the language the suite asserts copy in. */
export const openContext = async (browser, viewport, locale = 'en-GB') => {
  const context = await browser.newContext({
    hasTouch: viewport.hasTouch === true,
    locale,
    reducedMotion: 'reduce',
    viewport: { height: viewport.height, width: viewport.width },
  })
  // A cold Vite transforms the fixture's whole module graph on first load.
  context.setDefaultNavigationTimeout(180_000)
  context.setDefaultTimeout(30_000)
  return context
}

/**
 * Opens the fixture at one of the admin's own addresses. `mood` are the stub
 * server's knobs (`store=empty`, `viewer=installed`, …).
 */
export const openAt = async (context, at, mood = {}) => {
  const page = await context.newPage()
  const query = new URLSearchParams({ at, ...mood })
  await page.goto(`${ADMIN_URL}/e2e/agent-store/index.html?${query.toString()}`)
  await page.locator('[data-ready="true"]').first().waitFor({ timeout: 120_000 })
  return page
}

export const shoot = async (page, viewport, name) => {
  await page.waitForLoadState('networkidle')
  await page.screenshot({ fullPage: true, path: resolve(SCREENSHOTS, `${viewport.name}-${name}.png`) })
}

/** Every write the screens made, as the stub server recorded them. */
export const calls = (page) => page.evaluate(() => window.__agentStore.calls)

/** Where a doorway out of the screens under test led. */
export const leftTo = (page) => page.getByTestId('left-to').innerText()

/** The memory router's current address. */
export const address = (page) =>
  page.evaluate(() => {
    const { location } = window.__agentStoreRouter.state
    return `${location.pathname}${location.search}`
  })
