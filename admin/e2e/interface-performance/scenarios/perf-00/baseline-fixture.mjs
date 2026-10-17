import { createReadCacheFixtures, ids, channels } from '../../../read-cache/fixtures.mjs'

export { ids, channels }
export const uid = (number) => `a0000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const at = '2026-10-16T09:00:00.000Z'
const meta = (total) => ({ total, hasMore: false, nextCursor: null, prevCursor: null })
export const spaceId = uid(1)

// Reuse the read-cache journey's idle socket, with schema-valid acknowledgements
// so browser-console failures remain meaningful and keepalive frames are counted.
export const installIdleActivitySocket = (context, onSocket) => context.routeWebSocket('**/api/activity*', (socket) => {
  socket.onMessage((message) => {
    const frame = JSON.parse(String(message))
    if (frame.type === 'set_subscriptions') socket.send(JSON.stringify({ type: 'subscribed',
      scopes: frame.scopes, snapshot: { agents: [] } }))
    if (frame.type === 'ping') socket.send(JSON.stringify({ type: 'pong', ts: at }))
  })
  onSocket?.(socket)
})

export const installBaselineFixture = async (context, { threadRows = 1, cards = 50, pages = 100,
  role = 'admin', team = 'primary', uoa = false, products = 0, news = 0 } = {}) => {
  const shell = createReadCacheFixtures({ navigationStyle: 'tree', externallyManaged: uoa })
  const teamId = team === 'primary' ? ids.team : uid(2)
  const roots = Array.from({ length: threadRows }, (_, index) => ({
    id: uid(100 + index), threadId: channels[0].defaultThreadId,
    role: 'user', userId: ids.user, content: `Performance question ${index + 1}`,
    createdAt: at, reactions: [], agentId: null, rootMessageId: null, attachmentCount: 0,
  }))
  const replies = roots.map((root, index) => ({ ...root, id: uid(200 + index),
    rootMessageId: root.id, content: `Performance answer ${index + 1}` }))
  const productRows = Array.from({ length: products }, (_, index) => ({
    id: uid(20_000 + index), slug: `performance-product-${index + 1}`, name: `Performance product ${index + 1}`,
    accountLink: null, apiBaseUrl: null, authMode: 'oauth_mcp', capabilities: [], category: 'research',
    createdAt: at, updatedAt: at, defaultInstallState: 'native', healthDetail: null, healthStatus: 'setup_required',
    launchUrl: null, mcpCatalogEntryId: null, mcpInstallation: null, pluginManifestRef: `performance/${index + 1}`,
    setupHint: null, sortOrder: index, summary: 'Synthetic service.', teamEnablement: null,
  }))
  const articles = Array.from({ length: news }, (_, index) => ({
    id: uid(21_000 + index), title: `Performance news ${index + 1}`, body: 'Synthetic news article. '.repeat(1000),
    imageUrl: null, youtubeUrl: null, youtubeId: null, publishedAt: at, publicationVersion: index + 1,
    createdAt: at, updatedAt: at,
  }))
  const tasks = Array.from({ length: cards }, (_, index) => ({
    id: uid(300 + index), organizationId: ids.org, projectId: ids.project, boardId: ids.board,
    columnId: '11111111-1111-4111-8111-000000000006', position: index,
    iterationId: null, storyPoints: null, fieldValues: {}, externalLink: null,
    agentId: null, parentTaskId: null, type: null, runId: null, status: 'inbox', priority: 'medium',
    dueDate: null, archivedAt: null, title: `Performance ticket ${index + 1}`, purpose: null, detail: null,
    assigneeUserId: null, assigneeAgentId: null, assigneeName: null, ownerUserId: ids.user,
    ownerName: 'Reader', createdByUserId: ids.user, labels: [], commentCount: 0, attachmentCount: 0,
    viewerCanEdit: role === 'admin', createdAt: at, updatedAt: at,
  }))
  const documents = Array.from({ length: pages }, (_, index) => ({
    id: uid(1000 + index), spaceId, title: `Performance document ${index + 1}`, kind: 'document',
    parentPageId: null, metadata: {}, position: index, status: index % 2 ? 'published' : 'draft',
    labels: [], summary: null, createdAt: at, updatedAt: at, publishedVersionId: null,
    latestVersion: { id: uid(3000 + index), body: null, bodyIntegrityHash: 'a'.repeat(64),
      createdAt: at, authorType: 'user' }, publishedVersion: null,
    sourceRef: `knowledge:${uid(1000 + index)}`, visibilityReason: 'owner', policyChainTrace: [],
  }))
  const space = { id: spaceId, spaceId, name: 'Performance documents', canRead: true,
    canWrite: role === 'admin', canManageAccess: role === 'admin', visibility: 'private',
    writeRestricted: false, ownerAgentId: null, ownerUserId: ids.user, projectId: ids.project,
    projectName: 'Delivery', organizationId: ids.org, teamId, metadata: { personal: true },
    description: null, memberAgentIds: [], memberUserIds: [], sensitivityTier: 'normal',
    createdBy: ids.user, deletedAt: null, privateToAgentId: null, userId: ids.user, channelId: null, threadId: null,
    createdAt: at, updatedAt: at, sourceRef: `knowledge:${spaceId}`, visibilityReason: 'owner', policyChainTrace: [] }
  await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'interface-performance-synthetic'))
  await installIdleActivitySocket(context)
  await context.route('**/api/**', async (route, request) => {
    const url = new URL(request.url())
    const path = url.pathname
    const json = (data, paging) => route.fulfill({ json: { data, ...(paging ? { meta: paging } : {}) } })
    if (path === '/api/auth/me' || path === '/api/auth/me/preferences') {
      return json({ auth: { autoRedirectToSso: false, providerId: uoa ? 'uoa' : 'local', providerType: uoa ? 'uoa' : 'local' },
        context: { bootstrapMode: false, organizationId: ids.org, projectId: ids.project, teamId },
        session: { issuedAt: at, sessionId: uid(9) },
        user: { id: ids.user, displayName: 'Performance reader', email: 'performance@example.test',
          roleIds: [role], superAdmin: false, preferences: { navigationStyle: 'tree', language: 'en-GB' } } })
    }
    if (path === '/api/themes') return json({ themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false })
    if (path === '/api/announcements/banner') return json(null)
    if (path === '/api/news/attention') return json({ newest: articles[0] ? {
      id: articles[0].id, title: articles[0].title,
      publicationVersion: articles[0].publicationVersion,
    } : null, unreadCount: 0, notificationsMuted: false })
    if (path === '/api/news') return json({ articles, unreadCount: 0, notificationsMuted: false })
    if (path === '/api/integrations/products') return json(productRows)
    if (path === '/api/integrations/product-surfaces') return json(productRows.map(product => ({
      slug: product.slug, name: product.name, summary: product.summary, capabilities: product.capabilities,
      accountLink: product.accountLink, teamEnablement: product.teamEnablement,
      mcpInstallation: product.mcpInstallation, surfaces: [],
    })))
    const product = productRows.find((entry) => path === `/api/integrations/products/${entry.slug}/manifest`)
    if (product) return json({ apiVersion: 'integrations.nessie.io/v1', kind: 'NessieIntegrationPlugin',
      manifestRef: product.pluginManifestRef, productSlug: product.slug, name: product.name,
      version: '0.0.1', vendor: 'Synthetic fixture', install: [{ mode: 'link_out', availability: 'both',
        label: 'Open', requiredForAgentUse: false, setup: 'Open the team.' }],
      mcp: { catalogTemplate: null, toolBundleRef: null, tools: [] }, ui: { pages: [], cards: [], controls: [] },
      artifacts: [], privacy: { dataBoundary: 'none', defaultImportPolicy: 'none', prohibitedByDefault: [] },
      usage: { ledger: 'none', connectorType: null, costFields: [] }, surfaces: [] })
    if (team === 'independent' && ['/api/channels', '/api/projects', '/api/favorites', '/api/users',
      '/api/agents', '/api/agents/all', '/api/agents/directory'].includes(path)) return json([])
    if (team === 'independent' && path === '/api/teams') return json([{ id: teamId,
      name: 'Independent team', projectId: ids.project, projectIds: [], memberCount: 1,
      callProvider: 'jitsi', externallyManaged: uoa,
      callProviderAvailability: { jitsi: true, google_meet: false, microsoft_teams: false }, createdAt: at }])
    if (path === '/api/threads/activity') return json({ hasMore: false, unreadTotal: roots.length,
      items: roots.map((root, index) => ({ rootMessageId: root.id, threadId: root.threadId,
        threadTitle: null, threadAgentId: null, channelId: channels[0].id, channelLabel: 'General',
        root, latestReply: replies[index], recentReplies: [replies[index]], replyCount: 1, unread: true })) })
    if (path === '/api/threads/activity/summary') return json({ unreadTotal: roots.length })
    if (path === '/api/direct-messages/unread/summary') return json({ unreadTotal: 0 })
    const root = roots.find((item) => path === `/api/threads/${item.threadId}/messages/${item.id}`)
    if (root) return json({ message: root })
    if (path === `/api/threads/${channels[0].defaultThreadId}/messages` && url.searchParams.has('rootMessageId')) {
      return json(replies.filter((item) => item.rootMessageId === url.searchParams.get('rootMessageId')), meta(1))
    }
    if (path.includes('/boards/') && path.endsWith('/tasks')) return json({ tasks, truncated: false, epics: [] })
    if (path === '/api/knowledge-base/root') return json({ myDocuments: space, projects: [], shared: [],
      agentHomes: [], agentHomesTruncated: false, sharedTruncated: false, sharedWithMeCount: 0 })
    if (path === '/api/knowledge-base/my-docs') return json({ spaceId })
    if (path === '/api/knowledge-base/spaces') return json([space], meta(1))
    if (path === `/api/knowledge-base/spaces/${spaceId}`) return json(space)
    if (path === `/api/knowledge-base/spaces/${spaceId}/pages`) return json(documents)
    if (path === '/api/knowledge-base/storage-usage') return json({ usedBytes: '0', limitBytes: null })
    if (path === '/api/statuses') return json([])
    if (path === '/api/channels/directory') return json(channels, meta(channels.length))
    if (path === '/api/agents' && url.searchParams.has('listTab')) return json([{
      id: uid(10), name: 'Performance agent', role: 'assistant', status: 'idle', visibility: 'team',
      agentKind: 'shared', channelIds: [], createdAt: at, updatedAt: at, lastActivityAt: at,
      systemManaged: false, ownerUserId: null, owner: null, todosEnabled: false, provider: 'test',
      systemPrompt: 'Synthetic instructions. '.repeat(1000),
    }], meta(1))
    if (path.includes(uid(9999))) return route.fulfill({ status: 403,
      json: { error: { code: 'FORBIDDEN', message: 'Restricted synthetic content' } } })
    return shell.respond(route, request)
  })
  return { shell, ids, channels, spaceId, rowCounts: { threadRows, cards, pages, products, news },
    proof: 'mock-http', role, team, uoa, restrictedId: uid(9999),
    evidence: { ids: { ...ids, spaceId, selectedTeamId: teamId, restrictedId: uid(9999) },
      rowCounts: { threadRows, cards, pages, products, news }, role, team,
      identityPath: uoa ? 'uoa-shaped-mock-http' : 'local-shaped-mock-http' } }
}
