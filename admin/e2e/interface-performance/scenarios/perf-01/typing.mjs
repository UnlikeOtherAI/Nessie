import assert from 'node:assert/strict'
import { channels, ids, installBaselineFixture, uid } from '../perf-00/baseline-fixture.mjs'
import { go } from './startup.mjs'

const pages = 20
const pageSize = 50

const prepare = async ({ page, context, baseURL }) => {
  const fixture = await installBaselineFixture(context)
  fixture.loadedPages = new Set()
  await context.addInitScript(() => {
    window.__perfDateHeadingFormats = 0
    const originalDate = Date.prototype.toLocaleDateString
    Date.prototype.toLocaleDateString = function (...args) {
      window.__perfDateHeadingFormats += 1
      return originalDate.apply(this, args)
    }
    const OriginalFormatter = Intl.DateTimeFormat
    Intl.DateTimeFormat = class extends OriginalFormatter {
      constructor(locale, options) {
        super(locale, options)
        if (options?.day === 'numeric' && options?.month === 'short' && options?.year === 'numeric') {
          const format = this.format.bind(this)
          Object.defineProperty(this, 'format', { value: (...args) => {
            window.__perfDateHeadingFormats += 1
            return format(...args)
          } })
        }
      }
    }
  })
  await context.route(`**/api/threads/${channels[0].defaultThreadId}/messages*`, (route) => {
    const url = new URL(route.request().url())
    const pageIndex = Number(url.searchParams.get('before')?.replace('history-', '') ?? 0)
    fixture.loadedPages.add(pageIndex)
    const rows = Array.from({ length: pageSize }, (_, index) => {
      const ordinal = (pages - pageIndex - 1) * pageSize + index + 1
      return { id: uid(10_000 + ordinal), threadId: channels[0].defaultThreadId, userId: ids.user,
        role: 'user', agentId: null, rootMessageId: null, reactions: [], attachmentCount: 0,
        content: `Performance history message ${ordinal}`,
        createdAt: new Date(Date.UTC(2026, 0, 4, 0, ordinal)).toISOString() }
    })
    return route.fulfill({ json: { data: rows, meta: { hasMore: pageIndex < pages - 1,
      nextCursor: pageIndex < pages - 1 ? `history-${pageIndex + 1}` : null, prevCursor: null } } })
  })
  await go(page, baseURL, `/channels/${channels[0].id}`)
  await page.getByText('Performance history message 1000', { exact: true }).waitFor()
  const scroller = page.getByTestId('channel-content-scroll')
  for (let pageIndex = 1; pageIndex < pages; pageIndex += 1) {
    await scroller.evaluate((element) => {
      element.scrollTop = 0
      element.dispatchEvent(new Event('scroll'))
    })
    await page.getByText(`Performance history message ${(pages - pageIndex - 1) * pageSize + 1}`,
      { exact: true }).waitFor({ state: 'attached' })
  }
  assert.equal(fixture.loadedPages.size, pages)
  await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight })
  fixture.composer = page.locator('[contenteditable="true"]').filter({ visible: true }).first()
  await fixture.composer.click()
  await page.evaluate(() => { window.__perfDateHeadingFormats = 0 })
  return fixture
}

export const scenarios = [{
  id: 'perf-01-typing-20-pages', ticket: 'PERF-01', fixtureMode: 'mock-http',
  description: '100 actual composer input events with 20 loaded 50-message history pages', prepare,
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
      inputFrameMedianMs: latencies[49], inputFrameP95Ms: latencies[94], inputLatenciesMs: latencies,
      method: 'Playwright insertText followed by the next animation frame; full real channel/composer React path.' }
  },
}]
