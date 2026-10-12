const id = (n) => `71000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const date = '2026-10-12T09:30:00Z'
const skill = (n, name, category) => ({ id: id(n), slug: `skill-${n}`, name, category,
  description: 'Use this guidance when a task needs a real browser.', revision: 1,
  publishedReleaseId: id(90), createdAt: date, updatedAt: date })
const version = (n, pageId, versionNumber, body) => ({ id: id(n), pageId, versionNumber, body,
  changeComment: 'Clarify the next step.', authorType: 'user', authorId: id(5), createdAt: date })
const document = (n, title, parentPageId, body, kind = 'document') => ({
  id: id(n), skillId: id(1), title, parentPageId, kind, path: parentPageId ? `references/${title}` : title,
  status: 'published', revision: 1, publishedVersionId: kind === 'document' ? id(n + 100) : null,
  latestVersion: kind === 'document' ? version(n + 100, id(n), 25, body) : null,
  publishedVersion: kind === 'document' ? version(n + 101, id(n), 1, body) : null,
  createdAt: date, updatedAt: date,
})

/** Isolated transport for the real admin entry point, router and shell. */
export const installTransport = async (context) => {
  const state = { superAdmin: true, role: 'owner', denied: false, empty: false, failNext: null, calls: [],
    skills: [skill(1, 'Browser automation', 'Browser'), skill(2, 'Working with Clients', 'Product guidance'),
      ...Array.from({ length: 31 }, (_, i) => skill(i + 10, `Browser guidance ${i + 1}`, 'Browser')),
      ...Array.from({ length: 31 }, (_, i) => skill(i + 300, `Category guide ${i + 1}`, `Guidance ${i + 1}`))],
    pages: [document(70, 'SKILL.md', null,
      '# Browser automation\n\nStart with the page. Read the [linked reference](references/Guide%20with%20%C3%A9.md).'),
    document(71, 'references', null, undefined, 'folder'),
    document(72, 'Guide with é.md', id(71), '# Browser reference\n\nInspect the current page before acting.')],
  }
  state.versions = Array.from({ length: 25 }, (_, i) => version(200 + i, id(70), 25 - i,
    i ? '# Earlier browser guidance\n\nRead before acting.' : state.pages[0].latestVersion.body))
  state.pages[0].latestVersion = state.versions[0]
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'platform-skills-eval')
    localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'imported', token: 'platform-skills-eval' }))
  })
  await context.routeWebSocket('**/api/activity*', (socket) => socket.onMessage(() => {}))
  await context.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname
    const method = request.method(), body = request.postDataJSON()
    const send = (data, meta) => route.fulfill({ json: { data, ...(meta ? { meta } : {}) } })
    const error = (status, message) => route.fulfill({ status, json: { error: { code: 'EVALUATION', message } } })
    const paged = (rows, cursorOf) => {
      const cursor = url.searchParams.get('cursor'), limit = Number(url.searchParams.get('limit') ?? 20)
      const start = cursor ? rows.findIndex((row) => cursorOf(row) === cursor) + 1 : 0
      const data = rows.slice(start, start + limit), hasMore = start + limit < rows.length
      return send(data, { hasMore, nextCursor: hasMore ? cursorOf(data.at(-1)) : null, prevCursor: null })
    }
    if (path.startsWith('/api/platform-skills')) {
      state.calls.push({ path: path + url.search, method, body })
      if (Number(url.searchParams.get('limit')) > 50) return error(400, 'Page size exceeds management contract')
      if (!state.superAdmin || state.denied) return error(403, 'Platform superuser access required')
      if (method !== 'GET' && state.failNext) {
        const failure = state.failNext; state.failNext = null
        return error(failure, failure === 409 ? 'This revision changed.' : 'Invalid document filename.')
      }
      if (path === '/api/platform-skills/categories') {
        const categories = state.empty ? [] : [...new Set(state.skills.map((item) => item.category))].sort()
        return paged(categories, (row) => row)
      }
      if (path === '/api/platform-skills') {
        if (method === 'POST') {
          const result = { ...skill(500, body.name, body.category), ...body, publishedReleaseId: null }
          state.skills.push(result); return send(result)
        }
        const category = url.searchParams.get('category')
        return paged(state.skills.filter((item) => !category || item.category === category), (row) => row.id)
      }
      const [, , , skillId, section, pageId, action] = path.split('/')
      const current = state.skills.find((item) => item.id === skillId)
      if (!current) return error(404, 'Skill not found')
      if (section === 'publish') {
        current.publishedReleaseId = id(900); current.revision++
        return send({ releaseId: current.publishedReleaseId })
      }
      if (section === 'unpublish') {
        current.publishedReleaseId = null; current.revision++
        return send({ unpublished: true })
      }
      if (section !== 'pages') {
        if (method === 'PATCH') Object.assign(current, body, { revision: current.revision + 1 })
        return send(current)
      }
      if (!pageId) {
        if (method === 'POST') {
          const result = document(600 + state.pages.length, body.title, body.parentPageId, body.body, body.kind)
          result.skillId = skillId; result.status = 'draft'; state.pages.push(result); current.revision++
          return send(result)
        }
        return paged(state.pages.filter((item) => item.skillId === skillId).map((item) =>
          ({ ...item, latestVersion: null, publishedVersion: null })), (row) => row.id)
      }
      const page = state.pages.find((item) => item.id === pageId)
      if (!page) return error(404, 'Document not found')
      if (action === 'versions') return paged(state.versions, (row) => String(row.versionNumber))
      if (action === 'restore' || method === 'PATCH') {
        if (body.revision !== page.revision) return error(409, 'This revision changed.')
        const restored = action === 'restore' ? state.versions.find((item) => item.id === body.versionId) : undefined
        if (page.kind === 'document') {
          page.latestVersion = version(1000 + state.versions.length, page.id, state.versions.length + 1,
            restored?.body ?? body.body)
          state.versions.unshift(page.latestVersion)
        }
        if (body.status) { page.status = body.status; current.publishedReleaseId = null }
        if (body.title) page.title = body.title
        if ('parentPageId' in body) page.parentPageId = body.parentPageId
        page.path = page.parentPageId ? `${state.pages.find((item) => item.id === page.parentPageId).title}/${page.title}`
          : page.title
        page.revision++; current.revision++
      }
      return send(page)
    }
    let data
    if (['/api/projects', '/api/teams', '/api/channels', '/api/agents', '/api/users', '/api/favorites',
      '/api/presence', '/api/agents/all', '/api/integrations/products', '/api/workflow-runs', '/api/auth/providers',
      '/api/alerts', '/api/mcp/tools', '/api/alerts/presence'].includes(path)) data = []
    if (path === '/api/auth/accounts') data = { accounts: [] }
    if (path === '/api/news') data = { articles: [], unreadCount: 0, notificationsMuted: false }
    if (['/api/announcements/banner', '/api/personal-assistant', '/api/hosts/resolve'].includes(path)) data = null
    if (path.startsWith('/api/users/') && path.endsWith('/avatar')) return route.fulfill({ status: 204 })
    if (path === '/api/auth/me' || path === '/api/auth/me/preferences') data = {
      auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
      context: { bootstrapMode: false, organizationId: id(2), teamId: id(3), projectId: null, channelId: null },
      session: { issuedAt: date, sessionId: id(9) },
      user: { id: id(5), displayName: 'Fixture', email: 'fixture@example.test', roleIds: [state.role],
        superAdmin: state.superAdmin },
    }
    if (path === '/api/organizations/current') data = { id: id(2), name: 'Fixture',
      administration: { status: 'allowed' }, settings: {} }
    if (path === '/api/alerts/summary') data = { assignedWork: { projects: {}, total: 0 },
      knowledge: { projects: {}, total: 0 }, unreadCount: 0 }
    if (path === '/api/direct-messages/unread') data = { items: [] }
    if (path === '/api/threads/activity') data = { items: [], hasMore: false, nextCursor: null, unreadTotal: 0 }
    if (path === '/api/themes') data = { themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'dark', canManageOrganization: false, canManageTeam: false }
    if (['/api/presence/heartbeat', '/api/push-surfaces/heartbeat'].includes(path)) data = {}
    if (path === '/api/events/stream') return route.fulfill({ body: '', contentType: 'text/event-stream' })
    if (path === '/api/billing/capability') data = { canManageBilling: false }
    return data === undefined ? error(404, 'Endpoint outside this evaluation') : send(data)
  })
  return { state, id }
}
