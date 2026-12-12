import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { chromium, webkit } from 'playwright-core'
import { startAdmin, adminUrl, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { startGesture } from './lib/gesture.mjs'

const output = join(homedir(), '.nessie/testing/native-swipe-race')
await mkdir(output, { recursive: true })
const server = await startAdmin()
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({ headless: true })
    try {
      await warmAdmin(browser, '/channels')
      const clients = createCommsFixtures()
      const channel = {
        createdAt: '2026-09-30T10:00:00.000Z', updatedAt: '2026-09-30T10:00:00.000Z',
        id: clients.shell.ids.channel, defaultThreadId: clients.shell.ids.thread,
        label: 'Email triage', slug: 'email-triage', scope: 'standalone', type: 'standard',
        organizationId: clients.shell.ids.organization, teamId: clients.shell.ids.team,
        teamName: 'Delivery', projectId: clients.shell.ids.project, projectName: 'System', memberRole: 'owner',
        viewerCanManage: true, viewerCanManageAgents: false, viewerIsMember: true,
        visibility: 'private', unreadCount: 0, lastMessageAt: null,
      }
      const fixture = { respond: (route, request) => {
        const path = new URL(request.url()).pathname
        if (path === '/api/v1/messaging/channels') return route.fulfill({ json: { data: [channel] } })
        return clients.respond(route, request)
      } }
      const { context, page } = await createCommsPage(browser, fixture, 390, 844, true)
      await context.addInitScript(() => {
        window.__nessieNativeShell = { platform: 'ios', formFactor: 'phone',
          screenSections: ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search'] }
        window.__screens = []
        window.ReactNativeWebView = { postMessage: raw => {
          const message = JSON.parse(raw)
          if (message.type === 'nessie:screen') window.__screens.push(message)
        } }
      })
      const errors = []
      page.on('pageerror', error => errors.push(String(error)))
      const settle = () => page.waitForFunction(() => {
        const viewport = document.querySelector('[data-phone-navigation-viewport]')
        return viewport && !viewport.dataset.phoneNavigationDirection
          && viewport.dataset.phoneNavigationGesture === 'idle'
          && viewport.querySelector('[data-phone-navigation-layer="current"]')?.dataset.phoneNavigationPathname === location.pathname
      })
      try {
        await page.goto(`${adminUrl}/channels`)
        await page.waitForFunction(() => typeof window.__nessieSelectTab === 'function').catch(async error => {
          await page.screenshot({ path: join(output, `${engine.name()}-startup-failed.png`) })
          console.error({ engine: engine.name(), errors, unhandled: clients.shell.unhandled,
            text: await page.locator('body').innerText(), url: page.url() })
          throw error
        })
        await page.evaluate(() => window.__nessieNavigate('/channels/11111111-1111-4111-8111-111111111111'))
        await page.waitForURL('**/channels/11111111-1111-4111-8111-111111111111')
        await settle()
        // Partially reveal the menu, release below the commit threshold, and
        // immediately start another full swipe while the cancel is settling.
        let gesture = await startGesture(page)
        await gesture.move(115)
        await page.waitForTimeout(150)
        await gesture.end(115)
        gesture = await startGesture(page)
        await gesture.move(330)
        await gesture.end(330)
        await settle()
        // Hold the browser's asynchronous traversal after the swipe commits.
        // Native taps can arrive in this exact interval before popstate.
        await page.evaluate(() => {
          const go = history.go.bind(history)
          history.go = delta => {
            window.__releasePop = () => { history.go = go; go(delta) }
          }
        })
        gesture = await startGesture(page)
        await gesture.move(120)
        await gesture.move(260)
        await gesture.move(335)
        await gesture.end(335)
        await page.waitForFunction(() => typeof window.__releasePop === 'function')
        await page.evaluate(() => {
          window.__nessieSelectTab('/comms')
          window.__nessieSelectTab('/projects')
        })
        await page.waitForTimeout(50)
        await page.evaluate(() => window.__releasePop())
        await page.waitForTimeout(700)
        await settle()
        await page.screenshot({ path: join(output, `${engine.name()}-after-rapid-tabs.png`) })
        assert.equal(new URL(page.url()).pathname, '/projects', 'the latest tab tap wins over the pending swipe Back')
        assert.equal(await page.locator('[data-phone-navigation-layer="current"]').getAttribute('data-phone-navigation-pathname'), '/projects')
        assert.equal(await page.locator('[data-phone-navigation-layer="current"]').getAttribute('inert'), null)
        assert.equal(await page.evaluate(() => window.__screens.at(-1).section), 'projects')
        await page.evaluate(() => window.__nessieSelectTab('/channels'))
        await page.waitForURL('**/channels')
        await settle()
        assert.equal(new URL(page.url()).pathname, '/channels', 'navigation remains responsive')
        await page.locator('[data-phone-navigation-layer="current"] button[data-menu-part="link"]')
          .filter({ hasText: 'Email triage' }).click()
        await page.waitForURL('**/channels/11111111-1111-4111-8111-111111111111')
        await settle()
        assert.equal(await page.locator('[data-phone-navigation-layer="current"]').getAttribute('inert'), null)
        await page.screenshot({ path: join(output, `${engine.name()}-responsive-channel.png`) })
        assert.deepEqual(errors, [])
        assert.deepEqual(clients.shell.unhandled, [], 'every required HTTP boundary is covered')
        console.log(`${engine.name()}: partial/full swipes and pending-Back rapid tab taps passed`)
      } finally { await context.close() }
    } finally { await browser.close() }
  }
} finally { await server.stop() }
