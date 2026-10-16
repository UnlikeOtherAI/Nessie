import assert from 'node:assert/strict'
import { installBaselineFixture, uid, channels, ids } from '../perf-00/baseline-fixture.mjs'

// This HTTP fixture proves consumer work and rendering; it is never DB timing.
const prepareThreads = async (context, rows) => {
  await installBaselineFixture(context, { threadRows: rows })
  const at = '2026-10-16T09:00:00.000Z'
  const items = Array.from({ length: rows }, (_, index) => {
    const root = { id: uid(100 + index), threadId: channels[0].defaultThreadId,
      userId: ids.user, role: 'user', content: `Performance question ${index + 1}`,
      createdAt: at, attachmentCount: 0, reactions: [], replyCount: 10, replyParticipantIds: [] }
    const history = Array.from({ length: 10 }, (_, reply) => ({
      ...root, id: uid(10_000 + index * 100 + reply), rootMessageId: root.id, replyCount: 0,
      content: `Performance answer ${index + 1}/${reply + 1}`,
      createdAt: new Date(Date.parse(at) + reply * 1_000).toISOString(),
    }))
    return { rootMessageId: root.id, threadId: root.threadId, threadTitle: null, threadAgentId: null,
      channelId: channels[0].id, channelLabel: 'General', root, history,
      recentReplies: history.slice(-3), latestReply: history.at(-1), replyCount: 10, unread: true }
  })
  await context.route('**/api/**', async (route, request) => {
    const url = new URL(request.url())
    const json = (data, meta) => route.fulfill({ json: { data, ...(meta ? { meta } : {}) } })
    if (url.pathname === '/api/threads/activity') return json({ items: items.map(({ history: _history, ...item }) => item),
      unreadTotal: rows, hasMore: false }, { hasMore: false, nextCursor: null, prevCursor: null, total: rows })
    if (url.pathname === '/api/threads/activity/summary') return json({ unreadTotal: rows })
    if (url.pathname === '/api/direct-messages/unread/summary') return json({ unreadTotal: 0 })
    const item = items.find((row) => url.pathname === `/api/threads/${row.threadId}/messages/${row.rootMessageId}`)
    if (item) return json({ message: item.root })
    if (url.pathname === `/api/threads/${channels[0].defaultThreadId}/messages` && url.searchParams.has('rootMessageId')) {
      return json(items.find((row) => row.rootMessageId === url.searchParams.get('rootMessageId'))?.history ?? [],
        { hasMore: false, nextCursor: null, prevCursor: null })
    }
    return route.fallback()
  })
  return { rows, items }
}

const ready = async (page, rows) => {
  for (let index = 1; index <= rows; index += 1) {
    await page.getByText(`Performance question ${index}`, { exact: true }).waitFor({ state: 'attached' })
    await page.getByText(`Performance answer ${index}/10`, { exact: true }).waitFor({ state: 'attached' })
  }
  await page.locator('[contenteditable="true"]').first().waitFor()
}

export const scenarios = [1, 25].map((rows) => ({
  id: `perf-03-threads-${rows}`, ticket: 'PERF-03',
  description: `${rows} rich inbox cards with three recent replies and usable composers`,
  fixtureMode: 'mock-http', prepare: ({ context }) => prepareThreads(context, rows),
  run: async ({ page, baseURL }) => {
    await page.goto(`${baseURL}/threads`, { waitUntil: 'domcontentloaded' })
    await ready(page, rows)
  },
  finalize: async ({ result }) => {
    const gets = result.requestRecords.filter((request) => request.method === 'GET')
    const activity = gets.filter((request) => request.url.startsWith('/api/threads/activity')
      || request.url.startsWith('/api/direct-messages/unread'))
    const cardReads = gets.filter((request) => /^\/api\/threads\/[^/]+\/messages(?:\/|\?|$)/.test(request.url))
    result.threadBudget = {
      activityAndSummaryAttempts: activity.length, perCardRootOrHistoryAttempts: cardReads.length,
    }
    if (process.env.PERF03_ASSERT_BOUNDED === '1') {
      assert.ok(activity.length <= 3, `Expected at most 3 activity/summary reads, got ${activity.length}`)
      assert.equal(cardReads.length, 0)
    }
  },
}))

scenarios.push({
  id: 'perf-03-open-history', ticket: 'PERF-03', description: 'Earlier replies remain reachable from an inbox card',
  fixtureMode: 'mock-http', prepare: ({ context }) => prepareThreads(context, 1),
  run: async ({ page, baseURL }) => {
    await page.goto(`${baseURL}/threads`, { waitUntil: 'domcontentloaded' })
    await ready(page, 1)
    assert.equal(await page.getByText('Performance answer 1/1', { exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Open thread', exact: true }).click()
    await page.getByText('Performance answer 1/1', { exact: true }).waitFor()
    await page.locator('[contenteditable="true"]').filter({ visible: true }).last().waitFor()
  },
})
