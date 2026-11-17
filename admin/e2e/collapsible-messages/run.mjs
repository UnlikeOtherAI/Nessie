import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'

/**
 * The newest message in a conversation never folds, nothing collapses while it
 * is on screen, and only older messages fold.
 *
 * Pins, at 1280 and 390 px: a long story that is the newest message when the
 * conversation loads is whole; a second story arriving leaves the first whole
 * on screen, and so does the viewer's reply; opened again, both stories are
 * older and folded to 240px with "Show all", without animating; "Show all"
 * restores one, animating rather than snapping, and "Show less" folds it
 * again; a short message never folds; under reduced motion the toggle has no
 * transition.
 */

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/collapsible-messages')
const textOf = (page, id) => page.locator(`#msg-${id} [data-message-collapsed]`)
const heightOf = (page, id) => textOf(page, id).evaluate((node) => node.getBoundingClientRect().height)
const whole = async (page, id, why) => {
  assert.equal(await textOf(page, id).getAttribute('data-message-collapsed'), 'false', why)
  assert.ok(await heightOf(page, id) > 600, `${why} (whole height)`)
  assert.equal(await page.locator(`#msg-${id}`).getByRole('button', { name: 'Show all' }).count(), 0, why)
}

const VIEWER = '61000000-0000-4000-8000-000000000004'
const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { bootstrapMode: false, channelId: null, organizationId: '61000000-0000-4000-8000-000000000001',
    projectId: '61000000-0000-4000-8000-000000000002', teamId: '61000000-0000-4000-8000-000000000003' },
  session: { issuedAt: '2026-10-12T12:00:00Z', sessionId: 'session' },
  user: { id: VIEWER, displayName: 'Viewer', email: 'viewer@example.test', roleIds: ['member'] },
}

const openFixture = async (browser, width, options = {}) => {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width, height: 900 }, ...options })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'collapsible-fixture')
    localStorage.setItem('nessie.language', 'en-US')
  })
  // The row reads the session only; any other request is a regression.
  await context.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { data: me } })
    if (path === '/api/shell/boot') return route.fulfill({ json: { data: shellBootFixture(me) } })
    return route.fulfill({ status: 404, json: {} })
  })
  const page = await context.newPage()
  const errors = []
  page.setDefaultNavigationTimeout(180_000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${ADMIN_URL}/e2e/collapsible-messages/index.html`)
  await textOf(page, 'old-story').waitFor()
  return { context, errors, page }
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  for (const width of [1280, 390]) {
    const { context, errors, page } = await openFixture(browser, width)
    const shot = (name) => page.screenshot({ fullPage: true, path: resolve(screenshots, `${width}-${name}.png`) })

    await whole(page, 'old-story', 'the newest message is whole when the conversation loads')
    await shot('0-loaded-newest-whole')

    await page.evaluate(() => window.__collapsibleFixture.arrive())
    await textOf(page, 'story').waitFor()
    await whole(page, 'story', 'a story arriving as the newest message is whole')
    await whole(page, 'old-story', 'the story on screen stays whole once another arrives')
    await page.evaluate(() => window.__collapsibleFixture.reply())
    await page.locator('#msg-reply').waitFor()
    await page.waitForTimeout(600)
    await whole(page, 'story', 'a reply does not collapse the story on screen')
    assert.equal(await page.locator('#msg-reply [data-message-collapsed]').count(), 0, 'a short message never folds')
    await shot('1-after-reply-still-whole')

    await page.evaluate(() => window.__collapsibleFixture.reopen())
    await page.waitForTimeout(100)
    for (const id of ['old-story', 'story']) {
      assert.equal(await textOf(page, id).getAttribute('data-message-collapsed'), 'true', `${id} is older and folded`)
      assert.equal(await textOf(page, id).evaluate((node) => node.style.transition), '', 'opening folded does not animate')
      assert.equal(Math.round(await heightOf(page, id)), 240)
    }
    await shot('2-reopened-older-folded')

    const showAll = page.locator('#msg-story').getByRole('button', { name: 'Show all' })
    assert.equal(await showAll.getAttribute('aria-expanded'), 'false')
    await showAll.click()
    await page.waitForTimeout(120)
    const midway = await heightOf(page, 'story')
    assert.ok(midway > 240 && midway < 900, `the toggle animates (height mid-way ${midway})`)
    await page.waitForTimeout(600)
    assert.ok(await heightOf(page, 'story') > 600, 'Show all restores the whole story')
    const showLess = page.locator('#msg-story').getByRole('button', { name: 'Show less' })
    assert.equal(await showLess.getAttribute('aria-expanded'), 'true')
    await shot('3-expanded')
    await showLess.click()
    await page.waitForTimeout(600)
    assert.equal(Math.round(await heightOf(page, 'story')), 240, 'Show less folds it again')
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS ${width}px`)
  }

  const reduced = await openFixture(browser, 1280, { reducedMotion: 'reduce' })
  await reduced.page.evaluate(() => window.__collapsibleFixture.arrive())
  await textOf(reduced.page, 'story').waitFor()
  await reduced.page.evaluate(() => window.__collapsibleFixture.reopen())
  await reduced.page.locator('#msg-old-story').getByRole('button', { name: 'Show all' }).click()
  await reduced.page.waitForTimeout(50)
  assert.ok(await heightOf(reduced.page, 'old-story') > 600, 'reduced motion unfolds without a transition')
  await reduced.context.close()
  console.log('collapsible messages: all checks passed')
} finally {
  await browser.close()
  await stopProcess(admin)
}
