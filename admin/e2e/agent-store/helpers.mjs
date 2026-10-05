import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

export const SCREENSHOTS = process.env.AGENT_STORE_SHOTS_DIR?.trim()
  || resolve(REPO_ROOT, 'e2e/screenshots/agent-store')

export const VIEWPORTS = [
  { height: 900, name: 'desktop', width: 1280 },
  { hasTouch: true, height: 844, name: 'phone', width: 390 },
]

export const prepare = () => mkdir(SCREENSHOTS, { recursive: true })

/** A browser context at one viewport, in the language the suite asserts copy in. */
export const openContext = async (browser, viewport, locale = 'en-GB') => {
  const context = await browser.newContext({
    hasTouch: viewport.hasTouch === true,
    // A phone is a finger: this is what makes `(pointer: coarse)` true.
    isMobile: viewport.hasTouch === true,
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

/**
 * Presses a page-header action by its label. A narrow header folds what does
 * not fit behind "More page actions", so the action is looked for there when
 * it is not on the bar.
 */
export const pressHeaderAction = async (page, name) => {
  const onBar = page.getByRole('button', { exact: true, name })
  if (await onBar.first().isVisible().catch(() => false)) {
    await onBar.first().click()
    return
  }
  await page.getByRole('button', { name: 'More page actions' }).click()
  await page.getByRole('menuitem', { exact: true, name }).click()
}

/** A header action as it is offered: on the bar, or behind the fold. */
export const headerAction = async (page, name) => {
  const onBar = page.getByRole('button', { exact: true, name })
  if (await onBar.first().isVisible().catch(() => false)) return onBar.first()
  await page.getByRole('button', { name: 'More page actions' }).click()
  return page.getByRole('menuitem', { exact: true, name })
}

/** The publish flow's stub server state, as the page holds it. */
export const publishState = (page) =>
  page.evaluate(() => ({
    audience: window.__agentStorePublish.audience,
    drafts: window.__agentStorePublish.drafts,
    status: window.__agentStorePublish.status,
  }))

/** The decisions a reviewer posted, as the stub server recorded them. */
export const reviewDecisions = (page) => page.evaluate(() => window.__agentStoreReview.decisions)

/**
 * Chooses a tab by its label. A strip that does not fit collapses to a
 * dropdown showing the current tab, so the choice is made there instead.
 */
export const openTab = async (page, label, names, name) => {
  const tabs = page.getByRole('tablist', { name: label })
  if (await tabs.count()) {
    await tabs.getByRole('tab', { name }).click()
    return
  }
  await page.getByRole('button', { name: new RegExp(names.join('|')) }).first().click()
  await page.getByRole('listbox').getByRole('option', { name }).click()
}

/**
 * Chooses one option of a filter strip (`role="radiogroup"`). Where the strip
 * does not fit it collapses to a dropdown showing the current choice.
 */
export const chooseSegment = async (page, strip, name) => {
  const radio = strip.getByRole('radio', { name })
  if (await radio.count()) {
    await radio.click()
    return
  }
  await strip.getByRole('button').first().click()
  await page.getByRole('listbox').getByRole('option', { name }).click()
}
