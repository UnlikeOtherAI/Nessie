import { createMailFixtures } from '../connected-mail/fixtures.mjs'
import { routedIndexRecords } from './routed-index-records.mjs'

const timestamp = '2026-10-02T10:00:00.000Z'
const uid = (index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`

// Reuse the authenticated shell boundary. These lists run through the real
// routes and retained navigation layers, which an isolated page cannot test.
export const installRoutedIndexFixtures = async (context) => {
  const shell = createMailFixtures()
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'routed-index-fixture')
    class QuietWebSocket extends EventTarget {
      static CONNECTING = 0
      static OPEN = 1
      static CLOSING = 2
      static CLOSED = 3
      readyState = 1
      close() { this.readyState = 3; this.dispatchEvent(new Event('close')) }
      send() {}
    }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', async (route, request) => {
    const url = new URL(request.url())
    const path = url.pathname
    const json = (data, meta) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ data, ...(meta ? { meta } : {}) }),
    })
    if (path === '/api/v1/identity/teams') return json(Array.from({ length: 31 }, (_, index) => ({
      id: uid(index), name: `Team ${index + 1}`, memberCount: index + 1,
    })))
    if (/^\/api\/v1\/identity\/teams\/[^/]+\/avatar$/.test(path)) return route.fulfill({ status: 204 })
    if (path === '/api/v1/knowledge/storage-usage') return json({ usedBytes: '0', limitBytes: null })
    if (path === '/api/v1/knowledge/spaces') return json([])
    if (path === '/api/v1/knowledge/my-docs') return json({ spaceId: uid(90) })
    if (path === `/api/v1/knowledge/spaces/${uid(90)}`) return json({
      id: uid(90), name: 'My documents', canRead: true, canWrite: true, canManageAccess: true,
      visibility: 'private', writeRestricted: false, ownerAgentId: null, projectId: uid(91),
      metadata: {}, createdAt: timestamp, updatedAt: timestamp,
    })
    if (path === '/api/v1/knowledge/root') return json({
      myDocuments: { spaceId: uid(90), name: 'My documents', canWrite: true, canManageAccess: true,
        visibility: 'private', writeRestricted: false, ownerAgentId: null, projectId: uid(91),
        projectName: 'Launch', updatedAt: timestamp },
      projects: [], agentHomes: [], agentHomesTruncated: false,
      shared: [], sharedTruncated: false, sharedWithMeCount: 0,
    })
    if (path === '/api/v1/integrations/products/deep-water/research-runs') return json({
      items: [], meta: { total: 0, hasMore: false, nextCursor: null, prevCursor: null },
    })
    if (path === '/api/v1/identity/statuses') return json([{
      id: uid(80), label: 'Available', emoji: '💼', activeNow: false, isActive: false, schedules: [],
    }])
    if (path === '/api/v1/executors/executor-workspace-reviews/mine') return json([])
    if (path === '/api/v1/executors/executor-sessions') return json([], { total: 0, hasMore: false, nextCursor: null, prevCursor: null })
    if (path === '/api/v1/workflows/workflow-installations' || path === '/api/v1/workflows') return json([], {
      total: 0, hasMore: false, nextCursor: null, prevCursor: null,
    })
    const growingIndex = routedIndexRecords(url)
    if (!growingIndex && path !== '/api/v1/billing-platform/feedback' && path !== '/api/v1/billing-platform/ledger/tokens/pricing') return shell.respond(route, request)
    const all = growingIndex ?? Array.from({ length: 31 }, (_, index) => path === '/api/v1/billing-platform/feedback' ? {
      id: uid(index), title: `Feedback ${index + 1}`,
      body: 'A clear report describing the issue and what should happen.',
      createdAt: timestamp, status: 'saved', attachmentId: null, attachmentFilename: null,
      githubIssueNumber: null, githubIssueUrl: null,
    } : {
      profileId: uid(index), provider: 'example', modelPattern: `model-${index + 1}`, currency: 'USD',
      source: index ? 'provider_default' : 'manual', inputPerMillion: 1, outputPerMillion: 2,
      cachedInputPerMillion: 0.1, cachedOutputPerMillion: 0.25, cacheReadPerMillion: 0.5,
      cacheWritePerMillion: 0.75, effectiveFrom: timestamp, effectiveTo: null,
    })
    const size = Number(url.searchParams.get('limit') ?? 25)
    const cursor = Number(url.searchParams.get('cursor') ?? 0)
    const offset = url.searchParams.get('direction') === 'backward' ? Math.max(0, cursor - size) : cursor
    return json(all.slice(offset, offset + size), {
      total: all.length, hasMore: offset + size < all.length,
      nextCursor: offset + size < all.length ? String(offset + size) : null,
      prevCursor: offset > 0 ? String(offset) : null,
    })
  })
  return shell
}
