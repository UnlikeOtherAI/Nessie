import assert from 'node:assert/strict'
import { resolve } from 'node:path'

import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

/**
 * What every step of the DeepCRM tools runner shares: where the shots go, the
 * two widths every state is shot at, how a scenario is opened, and the
 * fixture's own record of what the page asked the server.
 */

export const SHOTS = resolve(REPO_ROOT, process.env.NESSIE_DEEPCRM_TOOLS_EVIDENCE_DIR ?? 'e2e/screenshots/deepcrm-tools')
// The fixture starts the admin's localisation, which follows the browser's
// language, so the runner pins the source language whose copy it asserts
// (British English, as Minis' en-GB Chrome would pick anyway) rather than the host's.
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

export const openScenario = async (browser, viewport, query, { hash = '' } = {}) => {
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
  await page.goto(`${ADMIN_URL}/e2e/deepcrm-tools/index.html?${query}${hash}`, { timeout: 180_000 })
  await page.locator('[data-ready="true"]').waitFor({ timeout: 60_000 })
  const close = async (label) => {
    const unknown = await fixture(page, 'unknown')
    assert.deepEqual(errors, [], `${label}: no page errors`)
    assert.deepEqual(unknown, [], `${label}: the page asked the fixture nothing it does not answer`)
    await context.close()
  }
  return { close, context, errors, page }
}

/** A value off `window.__deepCrmTools` (`calls`, `unknown`, `announced`, …). */
export const fixture = (page, key) => page.evaluate((name) => {
  const value = window.__deepCrmTools?.[name]
  return value === undefined ? null : JSON.parse(JSON.stringify(value))
}, key)

export const writes = async (page) => (await fixture(page, 'calls')) ?? []

/** Call one of the fixture's hooks (`changeTools`, `releaseSync`, `failNextBatch`). */
export const drive = (page, hook, ...args) => page.evaluate(
  ([name, values]) => window.__deepCrmTools[name](...values),
  [hook, args],
)

/** The DeepCRM section of the picker, by its title. */
export const deepCrmSection = (page, title = 'DeepCRM') => page.locator('[id^="agent-tool-deep-crm-"]')
  .filter({ has: page.getByRole('button', { exact: false, name: title }) }).first()

/** A level-2 group's header button and its switch, by DeepCRM's label. */
export const group = (page, label) => {
  const header = page.getByRole('button', { name: new RegExp(`^${label}, `) })
  const row = header.locator('xpath=..')
  return { header, row, switch: row.getByRole('switch') }
}

/** A tool row by DeepCRM's name, and its switch. */
export const toolRow = (page, name) => {
  const row = page.locator('[id^="agent-tool-"]').filter({ has: page.getByText(name, { exact: true }) }).last()
  return { row, switch: row.getByRole('switch') }
}
