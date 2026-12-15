import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

import { FIRST_PAGE_TIMEOUT_MS } from '../connected-mail/servers.mjs'
import { ADMIN_URL as adminUrl } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installSiteAgentFixture } from '../site-agent-clients/browser.mjs'
import { createCommsPage } from './browser-context.mjs'
import { createCommsFixtures } from './fixtures.mjs'

const waitForOverlayMotion = (page) => page.waitForFunction(() => document.getAnimations().every(animation =>
  (!animation.pending && animation.playState !== 'running') || animation.effect?.getComputedTiming().iterations === Infinity))

const clickObserved = (page, label, gesture) => page.evaluate(async ({ label, gesture }) => {
  const { tools } = window.__siteAgentClientsFixture
  const snapshot = await tools.inspect()
  if (snapshot.status !== 'observed') return snapshot
  const control = snapshot.value.controls.find(item => item.name.includes(label)
    && (gesture ? item.gestures?.includes(gesture) : item.role === 'menuitem' || item.role === 'button'))
  if (!control?.ref) return { status: 'missing', label,
    controls: snapshot.value.controls.map(({ name, role, gestures }) => ({ name, role, gestures })) }
  return tools.execute('page_click', { ref: control.ref, ...(gesture ? { gesture } : {}) })
}, { label, gesture })

const admin = await startAdmin({ reuseExisting: false, readyTimeoutMs: 720_000 })
let browser
try {
  assert.match(await (await fetch(adminUrl, { signal: AbortSignal.timeout(30_000) })).text(), /@vite\/client/)
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
  for (const width of [1280, 390]) {
    const fixture = createCommsFixtures()
    const { context, page } = await createCommsPage(browser, fixture, width, 850, false, width === 390)
    const errors = []
    const open = new Set()
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => open.add(request))
    page.on('requestfinished', request => open.delete(request))
    page.on('requestfailed', request => {
      errors.push(request.failure()?.errorText + ' ' + new URL(request.url()).pathname)
      open.delete(request)
    })
    try {
      await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`,
        { waitUntil: 'domcontentloaded', timeout: FIRST_PAGE_TIMEOUT_MS })
      const message = page.locator('article[data-nessie-site-agent-gestures="context"]')
        .filter({ hasText: 'Please check' })
      await message.waitFor({ timeout: 240_000 })
      await installSiteAgentFixture(page)
      for (const [action, method] of [['No reply needed', 'POST'], ['Needs a reply', 'DELETE']]) {
        await waitForOverlayMotion(page)
        const opened = await clickObserved(page, 'Please check', 'context')
        assert.equal(opened.status, 'dispatched', JSON.stringify(opened))
        await page.getByRole('menuitem', { name: action, exact: true }).waitFor()
        await waitForOverlayMotion(page)
        const mutation = page.waitForResponse(response => response.request().method() === method
          && response.url().endsWith(`/messages/${fixture.ids.inbound}/no-reply-needed`))
        const [response] = await Promise.all([mutation, clickObserved(page, action).then(clicked => {
          assert.equal(clicked.status, 'dispatched', JSON.stringify(clicked))
        })])
        assert.ok(response.ok())
        await message.getByText('No reply needed', { exact: true }).waitFor({ state: method === 'POST' ? 'visible' : 'hidden' })
      }
      console.log(`Message menu page tools passed at ${width}px`)
    } catch (error) {
      const waiting = [...open].slice(0, 5).map(request => new URL(request.url()).pathname)
      const body = await page.locator('body').innerText({ timeout: 5_000 }).catch(() => '')
      console.error(JSON.stringify({
        width, url: page.url(), waiting, errors: errors.slice(0, 10), body: body.slice(0, 240),
      }))
      throw error
    } finally {
      await context.close()
    }
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
