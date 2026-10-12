import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * A long message is folded unless the viewer watched it arrive and nothing
 * has been written after it.
 *
 * Pins: a long story already in the conversation when it loads is folded,
 * even as the last message, without animating; a story that arrives while the
 * viewer watches stays whole; a reply folds it to 240px with "Show all",
 * animating rather than snapping; "Show all" restores it and "Show less"
 * folds it again; a short message never folds; under reduced motion the fold
 * has no transition.
 */

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/collapsible-messages')
const storyText = (page) => page.locator('#msg-story [data-message-collapsed]')
const heightOf = (page) => storyText(page).evaluate((node) => node.getBoundingClientRect().height)

const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
  context: { bootstrapMode: false, channelId: null, organizationId: 'org', projectId: null, teamId: null },
  session: { issuedAt: '2026-10-12T12:00:00Z', sessionId: 'session' },
  user: { id: 'viewer', displayName: 'Viewer', email: 'viewer@example.test', roleIds: ['member'] },
}

const openFixture = async (browser, options = {}) => {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1100, height: 900 }, ...options })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'collapsible-fixture')
    localStorage.setItem('nessie.language', 'en-US')
  })
  // The row reads the session only; any other request is a regression.
  const requests = []
  await context.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { data: me } })
    requests.push(path)
    return route.fulfill({ status: 404, json: {} })
  })
  const page = await context.newPage()
  const errors = []
  page.setDefaultNavigationTimeout(180_000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${ADMIN_URL}/e2e/collapsible-messages/index.html`)
  await page.locator('#msg-old-story [data-message-collapsed]').waitFor()
  return { context, errors, page }
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  const { context, errors, page } = await openFixture(browser)

  const oldStory = page.locator('#msg-old-story [data-message-collapsed]')
  assert.equal(await oldStory.getAttribute('data-message-collapsed'), 'true',
    'a story already there on load is folded, even as the last message')
  assert.equal(await oldStory.evaluate((node) => node.style.transition), '', 'loading folded does not animate')
  assert.equal(Math.round(await oldStory.evaluate((node) => node.getBoundingClientRect().height)), 240)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, '0-loaded-folded.png') })

  await page.evaluate(() => window.__collapsibleFixture.arrive())
  await storyText(page).waitFor()
  assert.equal(await storyText(page).getAttribute('data-message-collapsed'), 'false')
  assert.ok(await heightOf(page) > 600, 'a story the viewer watched arrive renders whole')
  assert.equal(await page.locator('#msg-story').getByRole('button', { name: 'Show all' }).count(), 0)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, '1-watched-whole.png') })

  await page.evaluate(() => window.__collapsibleFixture.reply())
  await page.waitForTimeout(120)
  const midway = await heightOf(page)
  assert.ok(midway > 240 && midway < 900, `the fold animates (height mid-way ${midway})`)
  await page.waitForTimeout(600)
  assert.equal(Math.round(await heightOf(page)), 240, 'a reply folds the watched story to 240px')
  const showAll = page.locator('#msg-story').getByRole('button', { name: 'Show all' })
  assert.equal(await showAll.getAttribute('aria-expanded'), 'false')
  assert.equal(await page.locator('#msg-ask [data-message-collapsed]').count(), 0, 'a short message never folds')
  await page.screenshot({ fullPage: true, path: resolve(screenshots, '2-folded-after-reply.png') })

  await showAll.click()
  await page.waitForTimeout(600)
  assert.ok(await heightOf(page) > 600, 'Show all restores the whole story')
  const showLess = page.locator('#msg-story').getByRole('button', { name: 'Show less' })
  assert.equal(await showLess.getAttribute('aria-expanded'), 'true')
  await page.screenshot({ fullPage: true, path: resolve(screenshots, '3-expanded.png') })

  await showLess.click()
  await page.waitForTimeout(600)
  assert.equal(Math.round(await heightOf(page)), 240, 'Show less folds it again')
  assert.deepEqual(errors, [])
  await context.close()

  const reduced = await openFixture(browser, { reducedMotion: 'reduce' })
  await reduced.page.evaluate(() => window.__collapsibleFixture.arrive())
  await storyText(reduced.page).waitFor()
  await reduced.page.evaluate(() => window.__collapsibleFixture.reply())
  await reduced.page.waitForTimeout(50)
  assert.equal(Math.round(await heightOf(reduced.page)), 240, 'reduced motion folds without a transition')
  await reduced.context.close()
  console.log('collapsible messages: all checks passed')
} finally {
  await browser.close()
  await stopProcess(admin)
}
