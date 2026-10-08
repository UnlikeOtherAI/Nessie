import { createMailFixtures, ids } from '../connected-mail/fixtures.mjs'

export const spaceId = '00000000-0000-4000-8000-000000000091'
export const folderId = '00000000-0000-4000-8000-000000000092'
export const nestedId = '00000000-0000-4000-8000-000000000093'
export const reportId = '00000000-0000-4000-8000-000000000094'
export const plainId = '00000000-0000-4000-8000-000000000095'
const stamp = '2026-10-08T12:00:00.000Z'
export const markdown = `# Laundry options

## Key takeaways

**Outsourcing** reduces equipment needs. [12][18]

- Hotels retain control in-house. [18]
- Seasonal demand changes the comparison. [12]

| Option | Space |
| --- | --- |
| In-house | Equipment room |
| Outsourced | Linen storage |

\`Literal [99]\` is code.

## References

[12] Laundry operations guide — https://example.com/laundry
[18] Hotel linen study — https://example.org/hotel
`
const page = (id, title, kind, parentPageId, metadata = {}) => ({
  id, spaceId, title, kind, parentPageId, metadata, position: 0, status: 'draft',
  labels: [], summary: null, createdAt: stamp, updatedAt: stamp,
  latestVersion: kind === 'folder' ? null : { id, body: markdown, createdAt: stamp, authorType: 'user' },
  publishedVersion: null, publishedVersionId: null,
  sourceRef: `knowledge:${id}`, visibilityReason: 'owner', policyChainTrace: [],
})
const pages = [
  page(folderId, 'Hotel operations', 'folder', null),
  page(nestedId, 'Laundry', 'folder', folderId),
  page(reportId, 'In-house vs outsourced hotel laundry', 'document', nestedId,
    { deepWaterReport: { runId: reportId, reportFileId: reportId } }),
  page(plainId, 'Markdown notes', 'document', nestedId),
]
const space = {
  id: spaceId, spaceId, name: 'My Documents', canRead: true, canWrite: true, canManageAccess: true,
  visibility: 'private', writeRestricted: false, ownerAgentId: null, projectId: ids.project,
  metadata: { personal: true }, createdAt: stamp, updatedAt: stamp,
}
const meta = { total: 0, hasMore: false, nextCursor: null, prevCursor: null }
export const installDocumentFixtures = async (context) => {
  const shell = createMailFixtures()
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'document-reader-fixture')
    class QuietWebSocket extends EventTarget {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
      readyState = 1
      close() { this.readyState = 3; this.dispatchEvent(new Event('close')) }
      send() {}
    }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', async (route, request) => {
    const path = new URL(request.url()).pathname
    const json = (data, paging) => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ data, ...(paging ? { meta: paging } : {}) }) })
    if (path === '/api/knowledge-base/root') return json({
      myDocuments: space, projects: [], shared: [], agentHomes: [],
      agentHomesTruncated: false, sharedTruncated: false, sharedWithMeCount: 0,
    })
    if (path === '/api/knowledge-base/spaces') return json([space], { ...meta, total: 1 })
    if (path === '/api/knowledge-base/my-docs') return json({ spaceId })
    if (path === `/api/knowledge-base/spaces/${spaceId}`) return json(space)
    if (path === `/api/knowledge-base/spaces/${spaceId}/pages`) return json(pages)
    if (path === '/api/knowledge-base/storage-usage') return json({ usedBytes: '1000', limitBytes: null })
    const found = pages.find((entry) => path === `/api/knowledge-base/pages/${entry.id}`)
    if (found) return json(found)
    if (path.startsWith('/api/knowledge-base/') && /annotations|attachments|backlinks|triggers/.test(path)) return json([])
    return shell.respond(route, request)
  })
  return shell
}
