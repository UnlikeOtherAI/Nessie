// Clients and Dev say on their section buttons what waits there, as Channels,
// Projects and Docs do: the desktop rail, the phone tab bar and the native
// shell's `nessie:attention` tabs. A reader without Dev never asks for its
// count. Inside the Clients menu, Contact forms badges its unopened messages.
// Route-mocked; needs only the admin server.
//
// SECTION_COUNTS_BEFORE=1 takes the same pictures without asserting, for the
// Before column against the unchanged source.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { channels } from '../read-cache/fixtures.mjs'
import { COUNTS, UNREAD_SUBMISSIONS, contactForm, createSectionCountFixtures } from './fixtures.mjs'

const before = process.env.SECTION_COUNTS_BEFORE === '1'
const output = process.env.SECTION_COUNTS_SHOTS_DIR || resolve(REPO_ROOT, 'e2e/screenshots/section-counts')
const shot = (name) => resolve(output, `${before ? 'before' : 'after'}-${name}.png`)
const check = (run) => (before ? undefined : run())

/** The badge drawn on a navigation button, or null. */
const badgeOn = async (page, role, name) => {
  const button = page.getByRole(role, { name, exact: true }).filter({ visible: true })
  if (await button.count() === 0) return undefined
  const badge = button.locator('[data-nav-part="unread"]')
  return await badge.count() ? (await badge.innerText()).trim() : null
}

/**
 * The phone's More button has no label of its own, so its accessible name
 * carries its badge's number; it is found by its visible word instead.
 */
const moreBadge = async (page) => {
  const more = page.locator('.mobile-tabbar-item').filter({ hasText: 'More' }).filter({ visible: true })
  if (await more.count() === 0) return undefined
  const badge = more.locator('[data-nav-part="unread"]')
  return await badge.count() ? (await badge.innerText()).trim() : null
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
await mkdir(output, { recursive: true })
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))

  // The section buttons, from a screen in another section.
  for (const name of ['desktop', 'phone']) {
    const fixture = createSectionCountFixtures()
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'section-counts' })
    const { page, errors } = await context.newPage()
    await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
    try {
      await page.goto(`${ADMIN_URL}/channels/${channels[0].id}`, { waitUntil: 'domcontentloaded' })
      await page.getByText(`${channels[0].label} saved message`, { exact: true }).first().waitFor()
      if (!before) {
        await page.waitForFunction(() => [...document.querySelectorAll('[data-nav-part="unread"]')]
          .some((node) => node.getBoundingClientRect().width > 0))
      } else await page.waitForTimeout(2_000)
      await page.waitForTimeout(300)
      await page.screenshot({ path: shot(`${name}-section-buttons`) })
      await check(async () => {
        const role = name === 'desktop' ? 'link' : 'button'
        assert.equal(await badgeOn(page, role, 'Clients'), String(COUNTS.comms))
        const dev = await badgeOn(page, role, 'Dev')
        // On a phone Dev may be folded into More, which then says its count.
        assert.equal(dev === undefined ? await moreBadge(page) : dev, String(COUNTS.dev))
        assert.deepEqual([...new Set(fixture.counted)].sort(),
          ['/api/comms/conversations/attention-count', '/api/executor-sessions/waiting-count'])
        assert.deepEqual(errors, [])
      })
      console.log(`section-counts: ${name} Clients and Dev buttons say what waits`)
    } catch (error) {
      await page.screenshot({ path: shot(`${name}-failure`) })
      console.error({ errors, counted: fixture.counted })
      throw error
    } finally { await context.close() }
  }

  if (!before) {
    // A reader without the Dev section sees no Dev button and never asks for its count.
    const fixture = createSectionCountFixtures({ superAdmin: false })
    const context = await openViewportContext(browser, { name: 'desktop', route: fixture.respond, token: 'section-counts' })
    const { page, errors } = await context.newPage()
    await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
    try {
      await page.goto(`${ADMIN_URL}/channels/${channels[0].id}`, { waitUntil: 'domcontentloaded' })
      await page.getByText(`${channels[0].label} saved message`, { exact: true }).first().waitFor()
      await page.waitForFunction(() => document.querySelector('[data-nav-part="unread"]'))
      assert.equal(await badgeOn(page, 'link', 'Clients'), String(COUNTS.comms))
      assert.equal(await badgeOn(page, 'link', 'Dev'), undefined)
      await page.waitForTimeout(1_500)
      assert.ok(!fixture.counted.includes('/api/executor-sessions/waiting-count'), 'no request for a section the reader lacks')
      assert.deepEqual(errors, [])
      console.log('section-counts: without Dev, no Dev button and no Dev request')
    } finally { await context.close() }

    // The native shell's tabs: the same numbers in `nessie:attention`.
    const native = createSectionCountFixtures()
    const shell = await openViewportContext(browser, { name: 'phone', route: native.respond, token: 'section-counts' })
    const nativePage = await shell.newPage()
    await nativePage.page.addInitScript(() => {
      window.__posted = []
      window.ReactNativeWebView = { postMessage: (message) => window.__posted.push(message) }
    })
    await nativePage.page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
    try {
      await nativePage.page.goto(`${ADMIN_URL}/channels/${channels[0].id}`, { waitUntil: 'domcontentloaded' })
      const badges = await nativePage.page.waitForFunction((expected) => {
        const found = window.__posted.map((raw) => { try { return JSON.parse(raw) } catch { return null } })
          .filter((message) => message?.type === 'nessie:attention').at(-1)
        return found && found.badges.comms === expected.comms && found.badges.dev === expected.dev
          ? found.badges : null
      }, COUNTS)
      const posted = await badges.jsonValue()
      assert.equal(posted.comms, COUNTS.comms)
      assert.equal(posted.dev, COUNTS.dev)
      console.log('section-counts: the native shell receives the Clients and Dev counts')
    } finally { await shell.close() }
  }

  // Inside Clients: the Contact forms row badges the team's unopened messages.
  for (const [name, width, height] of [['desktop', 1280, 800], ['phone', 390, 844]]) {
    const { context, page } = await createCommsPage(browser, createCommsFixtures(), width, height, false, width <= 390)
    await context.route('**/api/comms/contact-forms', (route) => route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ data: { forms: [contactForm] } }),
    }))
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    try {
      await page.goto(`${ADMIN_URL}/comms`, { waitUntil: 'domcontentloaded' })
      const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
      const forms = menu.getByRole('link', { name: /^Contact forms/ })
      await forms.waitFor()
      if (!before) await forms.getByTestId('clients-contact-forms-unread').waitFor()
      else await page.waitForTimeout(2_000)
      await forms.scrollIntoViewIfNeeded()
      await page.waitForTimeout(300)
      await page.screenshot({ path: shot(`${name}-clients-menu`) })
      await check(async () => {
        // The number is the badge's visible part; its label is for screen readers.
        assert.equal((await forms.getByTestId('clients-contact-forms-unread').locator('[aria-hidden="true"]')
          .innerText()).trim(), String(UNREAD_SUBMISSIONS))
        assert.match(await forms.innerText(), /4 unread contact form messages/)
        assert.deepEqual(errors, [])
      })
      console.log(`section-counts: ${name} Contact forms row badges its unopened messages`)
    } catch (error) {
      await page.screenshot({ path: shot(`${name}-clients-failure`) })
      console.error({ errors })
      throw error
    } finally { await context.close() }
  }
} finally { await browser.close(); await stopProcess(admin) }
