import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { channels, ids, menuSavedReadFixture } from '../read-cache/menu-fixture.mjs'

const output = resolve(process.env.CHANNEL_HISTORY_OUTPUT ?? '.artifacts/channel-history')
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const results = []
const channel = channels[0]
const messages = Array.from({ length: 55 }, (_, index) => ({
  id: `99999999-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, threadId: channel.defaultThreadId,
  role: 'user', userId: ids.user, content: `History message ${index + 1}`, agentId: null, rootMessageId: null,
  createdAt: new Date(Date.UTC(2026, 10, 7, 10, index)).toISOString(), reactions: [],
}))
const observe = () => {
  window.historyLayouts = []
  window.historyShifts = []
  const sample = () => {
    const owner = document.querySelector('[data-phone-navigation-layer="current"]') ?? document
    const scroller = owner.querySelector('[data-testid="channel-content-scroll"]')
    if (scroller) {
      const box = scroller.getBoundingClientRect()
      const rect = { x: box.x, y: box.y, height: box.height, width: box.width }
      const previous = window.historyLayouts.at(-1)
      if (!previous || JSON.stringify(previous.rect) !== JSON.stringify(rect)) {
        window.historyLayouts.push({ at: performance.now(), rect, scrollHeight: scroller.scrollHeight })
      }
    }
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
  new PerformanceObserver(list => {
    const owner = document.querySelector('[data-phone-navigation-layer="current"]')
    for (const entry of list.getEntries()) {
      if (entry.hadRecentInput || !entry.sources.some(source => owner?.contains(source.node))) continue
      window.historyShifts.push({ at: entry.startTime, score: entry.value, sources: entry.sources.map(source => ({
        node: source.node?.closest('[data-testid]')?.getAttribute('data-testid') ?? source.node?.nodeName,
        tag: source.node?.tagName, classes: source.node?.className,
        transcript: source.node?.getAttribute('data-virtual-transcript'),
        dy: source.currentRect.y - source.previousRect.y, dh: source.currentRect.height - source.previousRect.height,
      })) })
    }
  }).observe({ buffered: true, type: 'layout-shift' })
}
try {
  assert((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const name of ['desktop', 'phone']) {
    const fixture = menuSavedReadFixture()
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'history-layout-fixture' })
    const { page, errors } = await context.newPage()
    await page.addInitScript(observe)
    await page.route('**/api/v1/workflows/settings/scoped?*', route => route.fulfill({ json: { data: { settings: [] } } }))
    await page.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204 }))
    await page.route('**/api/site-agent/pilot', route => route.fulfill({ json: {
      data: { enabled: false, canTeach: false },
    } }))
    await page.route('**/api/v1/workflows/workflow-runs*', route => route.fulfill({ json: { data: [] } }))
    await page.routeWebSocket('**/api/v1/messaging/activity*', socket => socket.onMessage(raw => {
      const message = JSON.parse(String(raw))
      if (message.type === 'set_subscriptions') socket.send(JSON.stringify({
        type: 'subscribed', scopes: message.scopes, snapshot: { agents: [] },
      }))
    }))
    let historyRequested = false
    let measuring = false
    let release
    const pending = new Promise(resolve => { release = resolve })
    await page.route('**/api/**', async route => {
      if (/\/api\/v1\/knowledge\/messages\/[^/]+\/attachments$/.test(new URL(route.request().url()).pathname)) {
        return route.fulfill({ json: { data: [] } })
      }
      if (new URL(route.request().url()).pathname === `/api/v1/messaging/threads/${channel.defaultThreadId}/messages`) {
        historyRequested = true
        await pending
        return route.fulfill({ json: { data: messages, meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      }
      if (measuring && ['fetch', 'xhr'].includes(route.request().resourceType())) {
        const path = new URL(route.request().url()).pathname
        let hash = 2166136261
        for (const char of path) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
        await new Promise(resolve => setTimeout(resolve, Math.round(150 + 1150 * ((hash >>> 0) / 4294967296))))
      }
      await route.fallback()
    })
    try {
      await page.goto(`${ADMIN_URL}/admin/personal/appearance`)
      await page.locator('h1').first().waitFor()
      await page.waitForTimeout(500)
      await page.evaluate(() => { window.historyLayouts = []; window.historyShifts = [] })
      measuring = true
      await page.evaluate(path => {
        history.pushState({}, '', path)
        window.dispatchEvent(new PopStateEvent('popstate'))
      }, `/channels/${channel.id}`)
      await page.waitForFunction(() => document.querySelector('[data-testid="channel-content-scroll"]'))
      const start = Date.now()
      while (!historyRequested && Date.now() - start < 10_000) await page.waitForTimeout(50)
      assert(historyRequested)
      await page.waitForTimeout(1_300)
      await page.screenshot({ path: resolve(output, `${name}-held.png`), animations: 'disabled' })
      const releasedAt = await page.evaluate(() => performance.now())
      release()
      await page.getByText('History message 55', { exact: true }).waitFor()
      await page.waitForTimeout(500)
      const result = await page.evaluate(() => ({ layouts: window.historyLayouts, shifts: window.historyShifts }))
      await page.screenshot({ path: resolve(output, `${name}-loaded.png`), animations: 'disabled' })
      result.score = result.shifts.reduce((sum, entry) => sum + entry.score, 0)
      result.historyScore = result.shifts.filter(entry => entry.at >= releasedAt)
        .reduce((sum, entry) => sum + entry.score, 0)
      const scroller = page.locator('[data-phone-navigation-layer="current"] [data-testid="channel-content-scroll"]')
      assert(await scroller.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight <= 2),
        'the first history lands at its newest message')
      results.push({ name, ...result, errors })
      assert.deepEqual(errors, [])
      if (process.env.CHANNEL_HISTORY_BASELINE !== '1') {
        assert.equal(result.historyScore, 0, 'history must not move the screen')
      }
      const transcript = scroller.locator('[data-virtual-transcript]')
      await transcript.evaluate(node => { window.historyTranscript = node })
      const date = scroller.locator('[data-feed-date-key]').first()
      await date.click()
      assert.equal(await date.getAttribute('aria-expanded'), 'false')
      assert(await transcript.evaluate(node => node === window.historyTranscript),
        'collapsing dates preserves the mounted transcript and its row memory')
      results.at(-1).dateCollapseRetainedTranscript = true
      await date.click()
      await scroller.evaluate(node => { node.scrollTop = node.scrollHeight })
      await page.goBack()
      await page.waitForURL('**/admin/personal/appearance')
      await page.goForward()
      await page.waitForURL(`**/channels/${channel.id}`)
      await page.locator('[data-phone-navigation-layer="current"]')
        .getByText('History message 55', { exact: true }).waitFor()
      results.at(-1).cachedRevisitShowsNewest = true
      await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
      console.log(JSON.stringify(results.at(-1)))
    } finally { release(); await context.close() }
  }
} finally { await browser.close(); await stopProcess(server) }
