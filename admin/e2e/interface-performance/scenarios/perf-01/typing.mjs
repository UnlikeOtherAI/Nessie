import assert from 'node:assert/strict'
import { channels, ids, installBaselineFixture, uid } from '../perf-00/baseline-fixture.mjs'
import { go } from './startup.mjs'
import { revealHistoryEdge, scrollTranscriptEdge, settleTranscript, transcriptSnapshot,
  verifyHistoryTraversal } from './transcript-probe.js'

const pages = 20
const pageSize = 50

export const prepareTypingFixture = async ({ page, context, baseURL }, historyPages = pages) => {
  const fixture = await installBaselineFixture(context)
  const assertionUrl = process.env.PERF01_ROW_STATE_ASSERT_CANDIDATE_URL
  fixture.assertRowBudget = Boolean(assertionUrl && new URL(baseURL).href === new URL(assertionUrl).href)
  fixture.historyPages = historyPages
  fixture.loadedPages = new Set()
  fixture.pageReads = []
  fixture.rows = new Map()
  fixture.updates = []
  let initialHistoryRequest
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
      if (parts.length === 6 && route.request().method() === 'GET') {
        return route.fulfill({ json: { data: { message: previous, viewerFollowing: false } } })
      }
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
    if (messageId) return route.fallback()
    const pageIndex = Number(url.searchParams.get('before')?.replace('history-', '') ?? 0)
    assert.ok(Number.isInteger(pageIndex) && pageIndex >= 0 && pageIndex < historyPages, 'An exact history cursor is required')
    if (pageIndex === 0) initialHistoryRequest ??= route.request()
    fixture.loadedPages.add(pageIndex)
    fixture.pageReads.push(pageIndex)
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
  // Arrival acknowledges the latest root, then refreshes its unread projections.
  // Await that real owning read before paging/traversal; do not hide either GET.
  let arrivalAcknowledged = false
  const isFirstPage = response => {
    const url = new URL(response.url())
    return response.request().method() === 'GET'
      && url.pathname === `/api/threads/${channels[0].defaultThreadId}/messages`
      && !url.searchParams.has('before') && !url.searchParams.has('rootMessageId')
  }
  const initial = page.waitForResponse(response =>
    isFirstPage(response) && response.request() === initialHistoryRequest)
  const acknowledged = page.waitForResponse(response => {
    if (response.request().method() !== 'POST'
      || new URL(response.url()).pathname !== `/api/threads/${channels[0].defaultThreadId}/read`) return false
    arrivalAcknowledged = true
    return true
  })
  const projected = page.waitForResponse(response => arrivalAcknowledged && isFirstPage(response)
    && response.request() !== initialHistoryRequest)
  const arrival = Promise.all([initial, acknowledged, projected]).then(async responses => {
    for (const response of responses) {
      assert.equal(response.status(), 200, 'The arrival read acknowledgement and history projection succeed')
      assert.equal(await response.finished(), null, 'Arrival responses finish before history preparation')
    }
    const reads = await Promise.all([responses[0], responses[2]].map(async response => {
      const sizes = await response.request().sizes()
      return { decodedBytes: (await response.body()).byteLength,
        responseBodyBytes: sizes.responseBodySize >= 0 ? sizes.responseBodySize : null }
    }))
    assert.deepEqual(fixture.pageReads, [0, 0], 'Arrival retains its initial GET and one acknowledged projection GET')
    fixture.evidence.arrivalRead = { acknowledgementStatus: responses[1].status(), historyReads: reads,
      method: 'Two actual completed first-page GETs around the arrival acknowledgement; not an eliminated read cost.' }
  })
  await Promise.all([go(page, baseURL, `/channels/${channels[0].id}`), arrival])
  await page.getByText(`Performance history message ${historyPages * pageSize}`, { exact: true }).waitFor()
  await settleTranscript(page)
  const scroller = page.getByTestId('channel-content-scroll')
  for (let pageIndex = 1; pageIndex < historyPages; pageIndex += 1) {
    if (!fixture.loadedPages.has(pageIndex)) {
      const response = page.waitForResponse(response => {
        const url = new URL(response.url())
        return url.pathname === `/api/threads/${channels[0].defaultThreadId}/messages`
          && url.searchParams.get('before') === `history-${pageIndex}`
      })
      await scroller.evaluate((element) => {
        element.scrollTop = 0
        element.dispatchEvent(new Event('scroll'))
      })
      assert.equal((await response).status(), 200)
      await (await response).finished()
    }
    await page.getByRole('status').filter({ hasText: 'Loading earlier messages…' }).waitFor({ state: 'hidden' })
    await settleTranscript(page)
  }
  assert.deepEqual([...fixture.loadedPages].sort((left, right) => left - right),
    Array.from({ length: historyPages }, (_, index) => index), 'Every exact cursor page was returned')
  assert.equal(fixture.rows.size, historyPages * pageSize)
  const readsBeforeTraversal = fixture.pageReads.length
  const orderedIds = [...fixture.rows.values()]
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
    .map(row => row.id)
  fixture.historyCoverage = await verifyHistoryTraversal(page, fixture, orderedIds)
  await revealHistoryEdge(page, uid(10_001), 'start')
  await revealHistoryEdge(page, uid(10_000 + historyPages * pageSize), 'end')
  fixture.preparedTranscript = await scrollTranscriptEdge(page, 'end')
  assert.equal(fixture.pageReads.length, readsBeforeTraversal, 'Rendered history traversal uses already-loaded client pages')
  fixture.historyCoverage.returnedPageCursors = [...fixture.loadedPages].sort((left, right) => left - right)
  fixture.historyCoverage.additionalReadsDuringTraversal = fixture.pageReads.length - readsBeforeTraversal
  if (fixture.preparedTranscript.windowed === 'true') {
    assert.ok(fixture.preparedTranscript.mountedIds.length < fixture.rows.size, 'The long transcript has a bounded mounted window')
  } else assert.equal(fixture.preparedTranscript.mountedIds.length, fixture.rows.size, 'Legacy full-DOM history is complete')
  fixture.composer = page.locator('[contenteditable="true"]').filter({ visible: true }).first()
  await fixture.composer.click()
  await settleTranscript(page)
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
    if (fixture.assertRowBudget) assert.equal(await page.evaluate(() => window.__perfDateHeadingFormats), 0,
      'Candidate composer input does not regroup the loaded history')
    fixture.completedTranscript = await transcriptSnapshot(page)
  },
  finalize: async ({ page, fixture, result }) => {
    const latencies = fixture.inputLatencies.sort((left, right) => left - right)
    result.typing = { loadedPages: pages, messages: pages * pageSize, edits: 100,
      historyCoverage: fixture.historyCoverage, preparedTranscript: fixture.preparedTranscript,
      completedTranscript: fixture.completedTranscript,
      dateHeadingFormattingCalls: await page.evaluate(() => window.__perfDateHeadingFormats),
      clockFormattingCalls: await page.evaluate(() => window.__perfClockFormats),
      inputFrameMedianMs: latencies[49], inputFrameP95Ms: latencies[94], inputLatenciesMs: latencies,
      method: 'Playwright insertText followed by the next animation frame; full real channel/composer React path.' }
  },
}]
