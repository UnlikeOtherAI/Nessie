import assert from 'node:assert/strict'
import { resolve } from 'node:path'

import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

/**
 * What every step of the skills runner shares: where the shots go, the two
 * widths every state is shot at, how a scenario is opened, and the fixture's
 * own record of what the page asked the server.
 */

export const SHOTS = resolve(REPO_ROOT, 'e2e/screenshots/skills')
// The fixture starts the admin's localisation, which follows the browser's
// language, so the runner pins the source language whose copy it asserts.
export const VIEWPORTS = [
  { name: 'desktop', options: { locale: 'en-GB', viewport: { height: 800, width: 1280 } }, width: 1280 },
  {
    name: 'phone',
    options: { hasTouch: true, isMobile: true, locale: 'en-GB', viewport: { height: 844, width: 390 } },
    width: 390,
  },
]

export const settled = async (page) => {
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
  await page.waitForTimeout(150)
}

export const assertNoSidewaysScroll = async (page, label) => {
  const { inner, scroll } = await page.evaluate(() => ({
    inner: window.innerWidth,
    scroll: document.documentElement.scrollWidth,
  }))
  assert.ok(scroll <= inner, `${label}: the page scrolls sideways (${scroll} > ${inner})`)
}

/** Every shot is `<state>-<width>.png`, and every shot is checked for sideways scroll first. */
export const shoot = async (page, state, viewport, { fullPage = true } = {}) => {
  await settled(page)
  await assertNoSidewaysScroll(page, `${state} at ${viewport.width}`)
  const path = resolve(SHOTS, `${state}-${viewport.width}.png`)
  await page.screenshot({ fullPage, path })
  return path
}

export const openScenario = async (browser, viewport, query) => {
  const context = await browser.newContext(viewport.options)
  // Nothing leaves for a real API: the fixture answers from its stub, and the
  // session and event stream are answered in the page.
  await context.route('**/api/**', (route) => route.fulfill({
    body: '{"error":{"message":"not in fixture"}}', contentType: 'application/json', status: 404,
  }))
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  // A fresh dev server's first page transforms the whole fixture graph, every
  // locale catalogue included, well past the 30 s default.
  await page.goto(`${ADMIN_URL}/e2e/skills/index.html?${query}`, { timeout: 180_000 })
  await page.locator('[data-ready="true"]').waitFor({ timeout: 60_000 })
  const close = async (label) => {
    const unknown = await fixture(page, 'unknown')
    assert.deepEqual(errors, [], `${label}: no page errors`)
    assert.deepEqual(unknown, [], `${label}: the page asked the fixture nothing it does not answer`)
    await context.close()
  }
  return { close, context, errors, page }
}

/** A value off `window.__skills` (`calls`, `unknown`, `importSkillMd`). */
export const fixture = (page, key) => page.evaluate((name) => {
  const value = window.__skills?.[name]
  return value === undefined ? null : JSON.parse(JSON.stringify(value))
}, key)

export const writes = async (page) => (await fixture(page, 'calls')) ?? []

export const waitForWrites = async (page, count) => {
  await page.waitForFunction((expected) => (window.__skills?.calls.length ?? 0) >= expected, count)
  return writes(page)
}

/** Where the memory router stands now. */
export const currentPath = (page) => page.evaluate(() => {
  const state = window.__skillsRouter?.state.location
  return state ? `${state.pathname}${state.search}` : null
})
