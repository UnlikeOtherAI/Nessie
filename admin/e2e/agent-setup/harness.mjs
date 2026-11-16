import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'

import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

/**
 * The agent-setup fixture page as the suite drives it: one page per case, the
 * fixture's recorded writes and Designer requests, every page error and
 * unanswered read collected, and a picture of each screen — with a second
 * picture when the page body scrolls, since the body, not the window, scrolls.
 */

const requestedScreenshots = process.env.AGENT_SETUP_SCREENSHOTS
if (requestedScreenshots) {
  const inside = relative(REPO_ROOT, resolve(requestedScreenshots))
  if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) {
    throw new Error('Agent setup screenshots must live outside the worktree.')
  }
}
export const SCREENSHOTS = resolve(
  requestedScreenshots ?? resolve(homedir(), '.nessie/testing/agent-setup'),
)
// A cold Vite transforms the fixture's whole module graph on first load.
const FIRST_LOAD_MS = Number(process.env.AGENT_SETUP_FIRST_LOAD_MS ?? 180_000)
export const SETTLE_MS = 60_000

export const createHarness = (context, viewport) => {
  const problems = []
  const shots = []

  const open = async (query) => {
    const page = await context.newPage()
    page.on('pageerror', (error) => problems.push(`${query}: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`${query}: ${message.text()}`)
    })
    const pending = new Set()
    page.on('request', request => pending.add(request.url()))
    page.on('requestfinished', request => pending.delete(request.url()))
    page.on('requestfailed', request => pending.delete(request.url()))
    try {
      await page.goto(`${ADMIN_URL}/e2e/agent-setup/index.html?${query}`, { waitUntil: 'commit' })
      await page.locator('[data-ready="true"]').waitFor({ timeout: FIRST_LOAD_MS })
    } catch (error) {
      console.error('Fixture did not render', { pending: [...pending], problems })
      throw error
    }
    page.query = query
    return page
  }

  const shoot = async (page, name, scrollBody = true) => {
    await page.waitForTimeout(300)
    const path = resolve(SCREENSHOTS, `${viewport.name}-${name}.png`)
    await page.screenshot({ path })
    shots.push(path)
    if (!scrollBody) return
    const scrolled = await page.evaluate(() => {
      const body = document.querySelector('.admin-page-body')
      if (!body || body.scrollHeight <= body.clientHeight + 8) return false
      body.scrollTop = body.scrollHeight
      return true
    })
    if (scrolled) {
      await page.waitForTimeout(200)
      const end = resolve(SCREENSHOTS, `${viewport.name}-${name}-end.png`)
      await page.screenshot({ path: end })
      shots.push(end)
      await page.evaluate(() => { document.querySelector('.admin-page-body').scrollTop = 0 })
    }
  }

  /** Close a case's page, after noting any read the fixture did not answer. */
  const close = async (page) => {
    const unanswered = await page.evaluate(() => window.__agentSetupFixture.unanswered)
    if (unanswered.length > 0) problems.push(`${page.query}: unanswered ${[...new Set(unanswered)].join(', ')}`)
    await page.close()
  }

  return { close, open, problems, shoot, shots, viewport }
}

/** What the fixture recorded, as plain data. */
export const fixtureState = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__agentSetupFixture)))

/** The writes to one path, in order. */
export const writesTo = async (page, path, method) => (await fixtureState(page)).writes
  .filter((write) => write.path === path && (!method || write.method === method))

export const PREFERENCES = '/api/auth/me/preferences'

/** Wait until the fixture has recorded `count` writes to `path`. */
export const waitForWrites = async (page, path, count) => {
  await page.waitForFunction(
    ([target, expected]) =>
      window.__agentSetupFixture.writes.filter((write) => write.path === target).length >= expected,
    [path, count],
    { timeout: SETTLE_MS },
  )
  return writesTo(page, path)
}

/** Give a write that should not happen the time it would have taken. */
export const settle = (page) => page.waitForTimeout(600)

/** The level card whose radio is checked, by level, or null. */
export const checkedLevel = (page) => page.evaluate(() => {
  const input = document.querySelector('[data-testid="agent-capability"] input[type="radio"]:checked')
  return input ? input.value : null
})

/** Each card's level and its estimate line, in the order they are drawn. */
export const levelCards = (page) => page.locator('[data-testid^="agent-capability-level-"]').evaluateAll((cards) =>
  cards.map((card) => ({
    estimate: card.querySelector('[data-testid="agent-capability-estimate"]')?.textContent ?? null,
    level: card.dataset.testid.replace('agent-capability-level-', ''),
    // The pill is the only place a card says it; no level's own words do.
    suggested: card.textContent.includes('Suggested'),
  })))

/** Hire an agent's web switch, in Advanced › Access: 'true', 'false' or 'mixed'. */
export const webSwitch = (page) => page.getByRole('switch', { exact: true, name: 'Search and read public web pages' })

/**
 * A header action. A narrow header moves the lower-priority ones into its
 * overflow menu, so look there when the button is not on the bar.
 */
export const pressHeaderAction = async (page, name) => {
  const direct = page.getByRole('button', { exact: true, name })
  if (await direct.count() > 0 && await direct.first().isVisible()) {
    await direct.first().click()
    return
  }
  await page.getByRole('button', { name: 'More page actions' }).first().click()
  await page.getByRole('menuitem', { exact: true, name }).click()
}

const CREATION_MODES = { configure: 'Advanced', create: 'Describe the job' }

/**
 * Hire an agent's mode as the strip shows it. A strip with no room becomes one
 * dropdown, whose trigger names the selection, so read whichever is drawn.
 */
export const creationMode = async (page) => {
  const tab = page.locator('#agent-creation-mode-tab-create')
  if (await tab.count() > 0 && await tab.isVisible()) {
    for (const value of Object.keys(CREATION_MODES)) {
      if (await page.locator(`#agent-creation-mode-tab-${value}`).getAttribute('aria-selected') === 'true') return value
    }
    return null
  }
  const label = (await page.getByRole('button', { name: 'How to set up the agent' }).innerText()).trim()
  return Object.keys(CREATION_MODES).find((value) => CREATION_MODES[value] === label) ?? null
}

export const chooseCreationMode = async (page, value) => {
  const tab = page.locator(`#agent-creation-mode-tab-${value}`)
  if (await tab.count() > 0 && await tab.isVisible()) {
    await tab.click()
  } else {
    await page.getByRole('button', { name: 'How to set up the agent' }).click()
    await page.getByRole('option', { exact: true, name: CREATION_MODES[value] }).click()
  }
  await expectEventually(() => creationMode(page), value, `Hire an agent's mode after choosing ${value}`)
}

/** Poll a reading until it equals what is expected, then assert it once more for the message. */
export const expectEventually = async (read, expected, message, timeout = SETTLE_MS) => {
  const deadline = Date.now() + timeout
  let actual = await read()
  while (JSON.stringify(actual) !== JSON.stringify(expected) && Date.now() < deadline) {
    await new Promise((done) => { setTimeout(done, 150) })
    actual = await read()
  }
  assert.deepEqual(actual, expected, message)
}

/** The PUT bodies to one agent, as the Access tab and the Save bar send them. */
export const agentWrites = async (page) =>
  (await fixtureState(page)).writes.filter((write) => /^\/api\/agents\/[^/]+$/.test(write.path))
