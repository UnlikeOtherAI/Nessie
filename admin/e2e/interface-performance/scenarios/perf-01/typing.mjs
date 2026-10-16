import assert from 'node:assert/strict'
import { channels, ids, installBaselineFixture, uid } from '../perf-00/baseline-fixture.mjs'
import { go } from './startup.mjs'

const pages = 20
const pageSize = 50

export const prepareTypingFixture = async ({ page, context, baseURL }, historyPages = pages) => {
  const fixture = await installBaselineFixture(context)
  fixture.historyPages = historyPages
  fixture.loadedPages = new Set()
  fixture.rows = new Map()
  fixture.updates = []
  await context.addInitScript(() => {
    window.__perfDateHeadingFormats = 0
    window.__perfClockFormats = 0
    window.__perfClockRows = {}
    const countClock = (value) => {
      const key = String(new Date(value).getTime())
      window.__perfClockFormats += 1
      window.__perfClockRows[key] = (window.__perfClockRows[key] ?? 0) + 1
    }
    const originalDate = Date.prototype.toLocaleDateString
    Date.prototype.toLocaleDateString = function (...args) {
      window.__perfDateHeadingFormats += 1
      return originalDate.apply(this, args)
    }
    const originalClock = Date.prototype.toLocaleTimeString
    Date.prototype.toLocaleTimeString = function (...args) {
      countClock(this)
      return originalClock.apply(this, args)
    }
    const OriginalFormatter = Intl.DateTimeFormat
    Intl.DateTimeFormat = class extends OriginalFormatter {
      constructor(locale, options) {
        super(locale, options)
        const counter = options?.day === 'numeric' && options?.month === 'short' && options?.year === 'numeric'
          ? '__perfDateHeadingFormats' : options?.hour && options?.minute ? '__perfClockFormats' : null
        if (counter) {
          const format = this.format.bind(this)
          Object.defineProperty(this, 'format', { value: (...args) => {
            if (counter === '__perfClockFormats') countClock(args[0])
            else window[counter] += 1
            return format(...args)
          } })
        }
      }
    }
  })
  await context.route(new RegExp(`/api/threads/${channels[0].defaultThreadId}/messages(?:[/?]|$)`), (route) => {
    const url = new URL(route.request().url())
    const parts = url.pathname.split('/')
    const messageId = parts[5]
    if (messageId && fixture.rows.has(messageId)) {
      const previous = fixture.rows.get(messageId)
      if (route.request().method() === 'PATCH') {
        const update = route.request().postDataJSON()
        fixture.updates.push(update)
        const next = { ...previous, ...update }
        fixture.rows.set(messageId, next)
        return route.fulfill({ json: { data: next } })
      }
      if (parts[6] === 'reactions' && route.request().method() === 'POST') {
        const { emoji } = route.request().postDataJSON()
        fixture.rows.set(messageId, { ...previous, reactions: [{ emoji, userId: ids.user, agentId: null }] })
        return route.fulfill({ json: { data: { ok: true } } })
      }
    }
    const pageIndex = Number(url.searchParams.get('before')?.replace('history-', '') ?? 0)
    fixture.loadedPages.add(pageIndex)
    const rows = Array.from({ length: pageSize }, (_, index) => {
      const ordinal = (historyPages - pageIndex - 1) * pageSize + index + 1
      const row = { id: uid(10_000 + ordinal), threadId: channels[0].defaultThreadId, userId: ids.user,
        role: 'user', agentId: null, rootMessageId: null, reactions: [], attachmentCount: 0,
        content: `Performance history message ${ordinal}`,
        createdAt: new Date(Date.UTC(2026, 0, 4, 0, ordinal)).toISOString() }
      if (!fixture.rows.has(row.id)) fixture.rows.set(row.id, row)
      return fixture.rows.get(row.id)
    })
    return route.fulfill({ json: { data: rows, meta: { hasMore: pageIndex < historyPages - 1,
      nextCursor: pageIndex < historyPages - 1 ? `history-${pageIndex + 1}` : null, prevCursor: null } } })
  })
  await go(page, baseURL, `/channels/${channels[0].id}`)
  await page.getByText(`Performance history message ${historyPages * pageSize}`, { exact: true }).waitFor()
  const scroller = page.getByTestId('channel-content-scroll')
  for (let pageIndex = 1; pageIndex < historyPages; pageIndex += 1) {
    await scroller.evaluate((element) => {
      element.scrollTop = 0
      element.dispatchEvent(new Event('scroll'))
    })
    await page.getByText(`Performance history message ${(historyPages - pageIndex - 1) * pageSize + 1}`,
      { exact: true }).waitFor({ state: 'attached' })
    await page.getByRole('status').filter({ hasText: 'Loading earlier messages…' }).waitFor({ state: 'hidden' })
  }
  assert.equal(fixture.loadedPages.size, historyPages)
  assert.equal(await page.locator('[data-message-id]').count(), historyPages * pageSize)
  await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight })
  fixture.composer = page.locator('[contenteditable="true"]').filter({ visible: true }).first()
  await fixture.composer.click()
  await page.evaluate(() => {
    window.__perfDateHeadingFormats = 0; window.__perfClockFormats = 0; window.__perfClockRows = {}
  })
  return fixture
}

export const scenarios = [{
  id: 'perf-01-typing-20-pages', ticket: 'PERF-01', fixtureMode: 'mock-http',
  description: '100 actual composer input events with 20 loaded 50-message history pages', prepare: prepareTypingFixture,
  run: async ({ page, fixture }) => {
    fixture.inputLatencies = []
    for (let index = 0; index < 100; index += 1) {
      const started = performance.now()
      await page.keyboard.insertText('a')
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
      fixture.inputLatencies.push(performance.now() - started)
    }
    assert.equal((await fixture.composer.innerText()).replaceAll('\n', '').length, 100)
    assert.equal(fixture.loadedPages.size, pages)
  },
  finalize: async ({ page, fixture, result }) => {
    const latencies = fixture.inputLatencies.sort((left, right) => left - right)
    result.typing = { loadedPages: pages, messages: pages * pageSize, edits: 100,
      dateHeadingFormattingCalls: await page.evaluate(() => window.__perfDateHeadingFormats),
      clockFormattingCalls: await page.evaluate(() => window.__perfClockFormats),
      inputFrameMedianMs: latencies[49], inputFrameP95Ms: latencies[94], inputLatenciesMs: latencies,
      method: 'Playwright insertText followed by the next animation frame; full real channel/composer React path.' }
  },
}]
