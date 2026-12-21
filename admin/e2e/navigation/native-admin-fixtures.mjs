import { createTabletNavigationFixtures } from './tablet-sidebar-fixtures.mjs'

// Shared with the installed shell fixture. The first export fails and the second
// returns an entitled, complete document home. Nothing reaches a real account.
export function createNativeAdminFixtures() {
  const base = createTabletNavigationFixtures()
  const date = '2026-12-18T14:10:00.000Z'
  const id = n => '526d9dbf-5650-4410-98a9-' + String(n).padStart(12, '0')
  const user = '66666666-6666-4666-8666-666666666666'
  const agent = { id: id(1), name: 'Studio assistant', role: 'Illustration', status: 'idle', visibility: 'team',
    ownerUserId: user, owner: { userId: user, displayName: 'Alex Example', ownerState: 'active' },
    todosEnabled: true, channelIds: [], createdAt: date, updatedAt: date, lastActivityAt: date }
  const page = { id: id(2), spaceId: id(3), title: 'First proof', summary: null, metadata: null,
    kind: 'document', parentPageId: null, position: 0, status: 'draft', labels: [], latestVersion: null,
    publishedVersion: null, publishedVersionId: null, childPageIds: [], revision: 1, organizationId: id(4),
    projectId: id(5), visibility: 'private', sensitivityTier: 'normal', taskId: null, createdBy: user,
    deletedAt: null, createdAt: date, updatedAt: date, sourceRef: 'fixture', visibilityReason: 'private',
    policyChainTrace: [] }
  const body = 'A blue map of Reykjavík.\n'
  const stats = { exports: 0, deletes: 0 }
  const path = '/api/v1/agents/' + agent.id
  const respond = (route, request) => {
    const { pathname, searchParams } = new URL(request.url())
    const result = (data, meta) => route.fulfill({ json: { data, meta } })
    if (request.method() === 'GET') {
      if (pathname === '/api/v1/agents') {
        const tab = searchParams.get('listTab')
        const rows = stats.deletes || (tab && tab !== 'shared') ? [] : [agent]
        return result(rows, { total: rows.length, hasMore: false, nextCursor: null, prevCursor: null })
      }
      if (pathname === path + '/deletion-documents') {
        stats.exports++
        if (stats.exports === 1) return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
        return result([{ id: page.spaceId, name: 'Studio', pageCount: 1 }])
      }
      if (pathname === '/api/v1/knowledge/spaces/' + page.spaceId + '/page-summaries') return result([page])
      if (pathname === '/api/v1/knowledge/pages/' + page.id) return result({ ...page, latestVersion: { body } })
    }
    if (pathname === path && request.method() === 'DELETE' && searchParams.get('deleteDocuments') === 'true') {
      stats.deletes++
      return route.fulfill({ status: 204 })
    }
    return base.respond(route, request)
  }
  return { agent, body, stats, respond }
}
