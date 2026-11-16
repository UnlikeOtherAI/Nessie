import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createReadCacheFixtures } from '../read-cache/fixtures.mjs'

// The Alerts page: every row says what it is and opens it, and a row on
// screen is read by sight (docs/standards/user-alerts.md → "What a row says
// and where it opens"). Route-mocked; no database.
//
//   node e2e/alert-rows/run.mjs            the checks, and After pictures
//   ALERT_ROWS_BEFORE=1 node e2e/alert-rows/run.mjs   pictures only, for a base revision
//   ALERT_ROWS_SHOTS=<dir>                  where the pictures go
const before = process.env.ALERT_ROWS_BEFORE === '1'
const output = process.env.ALERT_ROWS_SHOTS ?? resolve(REPO_ROOT, 'e2e/screenshots/alert-rows')
const uuid = (n) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`
const at = '2026-11-16T09:00:00Z'
const VERSION_ID = uuid(90)

const row = (n, fields) => ({
  id: uuid(n), kind: 'mention', messageId: null, rootMessageId: null, threadId: null, channelId: null,
  channelLabel: null, projectId: null, taskId: null, knowledgePageId: null, triggerId: null,
  boardSourceId: null, workflowRunId: null, callId: null, metadata: null, actorUserId: null,
  actorAgentId: null, actorDisplayName: null, readAt: null, createdAt: at, ...fields,
})
const listing = (reason) => ({ listingName: 'Harbour Books helper', reason, slug: 'harbour-books-helper',
  versionId: VERSION_ID, versionNumber: 3 })

const createFixtures = () => {
  const base = createReadCacheFixtures()
  const read = new Set()
  const reads = []
  const rows = () => [
    row(1, { kind: 'agent_store', actorDisplayName: 'Jiří Dvořák', agentStore: listing('submitted') }),
    row(2, { kind: 'agent_store', agentStore: listing('changes_requested') }),
    row(3, { kind: 'approval_requested', actorDisplayName: 'Research agent', channelId: uuid(50),
      threadId: uuid(51), messageId: uuid(52), channelLabel: 'Assistant' }),
    row(4, { kind: 'mention', actorDisplayName: 'Jana Nováková', channelId: uuid(50), channelLabel: 'General' }),
  ].map((alert) => (read.has(alert.id) ? { ...alert, readAt: at } : alert))
  const respond = async (route) => {
    const url = new URL(route.request().url())
    const json = (data, meta) => route.fulfill({ json: meta ? { data, meta } : { data } })
    if (url.pathname === '/api/alerts') {
      const listed = rows().filter((alert) => url.searchParams.get('unread') !== 'true' || !alert.readAt)
      return json(listed, { hasMore: false, nextCursor: null, prevCursor: null, total: listed.length })
    }
    if (url.pathname === '/api/alerts/summary') return json({
      assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 },
      unreadCount: rows().filter((alert) => !alert.readAt).length,
    })
    if (url.pathname === '/api/alerts/read' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON()
      reads.push(body)
      for (const id of body?.ids ?? []) read.add(id)
      return json({ read: body?.ids?.length ?? 0, unreadCount: rows().filter((alert) => !alert.readAt).length })
    }
    return base.respond(route)
  }
  return { reads, respond }
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
await mkdir(output, { recursive: true })
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  for (const name of ['desktop', 'phone']) {
    const fixture = createFixtures()
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'alert-rows-fixture' })
    const { page, errors } = await context.newPage()
    await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
    try {
      await page.goto(`${ADMIN_URL}/alerts`, { waitUntil: 'domcontentloaded' })
      await page.getByText(/Jana Nováková/).first().waitFor()
      // PageArrival hides the body until the page has settled.
      await page.waitForTimeout(300)
      await page.screenshot({ path: resolve(output, `${name}-${before ? 'before' : 'after'}.png`) })
      if (before) {
        console.log(`alert-rows: ${name} before picture taken`)
        continue
      }
      await page.getByText('Jiří Dvořák sent Harbour Books helper for Agent Store review').waitFor()
      await page.getByText('Nessie asked for changes to Harbour Books helper').waitFor()
      // Seen on screen, read together, in one request.
      await page.waitForFunction(() => document.querySelectorAll('li .font-semibold').length === 0)
      assert.equal(fixture.reads.length, 1, JSON.stringify(fixture.reads))
      assert.deepEqual([...fixture.reads[0].ids].sort(), [uuid(1), uuid(2), uuid(3), uuid(4)])
      await page.screenshot({ path: resolve(output, `${name}-after-read.png`) })
      assert.deepEqual(errors, [])
      await page.getByText('Jiří Dvořák sent Harbour Books helper for Agent Store review').click()
      await page.waitForURL(new RegExp(`/admin/advanced/agent-store-review/${VERSION_ID}`))
      assert.equal(fixture.reads.length, 1, 'opening a read row sends nothing more')
      console.log(`alert-rows: ${name} lines, read by sight and the review link passed`)
    } catch (error) {
      await page.screenshot({ path: resolve(output, `${name}-failure.png`) })
      console.error({ errors, reads: fixture.reads })
      throw error
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
