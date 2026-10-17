import assert from 'node:assert/strict'
import { installSpaces, pageRows, uid } from './fixture.mjs'

/** Browser-only mutation fixture. Native completion/body omission has a separate real HTTP/PG regression. */
export const installSavedReplyWrites = async context => {
  const fixture = await installSpaces(context)
  const requests = [], pages = new Map()
  let nextId = 180_000
  const bodyless = page => ({ ...page,
    latestVersion: page.latestVersion ? { ...page.latestVersion, body: null } : null,
    publishedVersion: page.publishedVersion ? { ...page.publishedVersion, body: null } : null,
  })
  await context.route('**/api/knowledge-base/**', (route, request) => {
    const url = new URL(request.url()), method = request.method()
    requests.push({ method, path: url.pathname, cursor: url.searchParams.get('cursor') })
    const send = data => route.fulfill({ json: { data } })
    if (url.pathname === '/api/knowledge-base/spaces') {
      if (method === 'GET') {
        assert.equal(url.searchParams.get('teamOwnedOnly'), 'true')
        fixture.reads.push({ limit: Number(url.searchParams.get('limit')), teamOwnedOnly: 'true' })
        return route.fulfill({ json: pageRows(fixture.spaces, url.searchParams) })
      }
      const input = request.postDataJSON()
      assert.equal(input.teamId, fixture.teamId)
      const created = { ...fixture.spaces[0], id: uid(nextId++), name: input.name,
        createdAt: '2026-10-17T12:00:00.000Z', updatedAt: '2026-10-17T12:00:00.000Z' }
      fixture.spaces.unshift(created)
      fixture.createdSpace = created
      return send(created)
    }
    if (url.pathname === '/api/knowledge-base/search') {
      const input = request.postDataJSON()
      return route.fulfill({ json: { data: [...pages.values()].filter(page => page.spaceId === input.spaceId)
        .map(page => ({ page, snippet: page.title })), meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    const space = fixture.spaces.find(row => url.pathname === `/api/knowledge-base/spaces/${row.id}`
      || url.pathname === `/api/knowledge-base/spaces/${row.id}/pages`)
    if (space && url.pathname.endsWith('/pages')) {
      if (method === 'GET') return route.fulfill({ json: {
        data: [...pages.values()].filter(page => page.spaceId === space.id).map(bodyless),
        meta: { hasMore: false, nextCursor: null, prevCursor: null },
      } })
      const input = request.postDataJSON(), id = uid(nextId++), at = new Date().toISOString()
      const page = { ...input, id, spaceId: space.id, kind: 'document', summary: null, metadata: input.metadata ?? null,
        parentPageId: null, position: 0, status: 'draft', labels: input.labels ?? [], revision: 1,
        latestVersion: { id: uid(nextId++), pageId: id, versionNumber: 1, body: input.body,
          bodyRef: null, attachmentId: null, sourceContentHash: null, authorType: 'user',
          authorId: space.createdBy, changeComment: null, createdAt: at },
        publishedVersion: null, publishedVersionId: null, createdAt: at, updatedAt: at,
        sourceRef: `knowledge:page:${id}`, visibilityReason: 'team', policyChainTrace: [] }
      pages.set(id, page)
      return send(page)
    }
    if (space) return send(space)
    const page = [...pages.values()].find(row => url.pathname.startsWith(`/api/knowledge-base/pages/${row.id}`))
    if (page) {
      if (url.pathname.endsWith('/publish')) {
        page.status = 'published'
        page.publishedVersion = page.latestVersion
        page.publishedVersionId = page.latestVersion.id
      } else if (method === 'PATCH') {
        assert.equal(request.headers()['if-match'], String(page.revision))
        const input = request.postDataJSON()
        Object.assign(page, { ...input, revision: page.revision + 1,
          latestVersion: { ...page.latestVersion, id: uid(nextId++),
            versionNumber: page.latestVersion.versionNumber + 1,
            body: input.body } })
      }
      return send(page)
    }
    return route.fallback()
  })
  return { ...fixture, requests, pages, get createdSpace() { return fixture.createdSpace },
    evidence: { ...fixture.evidence, importContract: 'complete body-free native shape; real HTTP separately tested' } }
}
