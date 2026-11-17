import { agentPageFixture, agentPageLiveFixture } from '../agent-tabs/page-fixture.mjs'

const id = (n) => `71000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const date = '2026-10-12T09:30:00Z'
const source = { repository: 'https://github.com/UnlikeOtherAI/nessie-skills', commit: 'b'.repeat(40),
  paths: ['skills/browser/SKILL.md'], authors: ['Nessie'], license: 'MIT', notices: ['Copyright Nessie'],
  changes: 'Reviewed for Nessie browser access.',
  distribution: { repository: 'https://github.com/UnlikeOtherAI/nessie-skills', commit: 'b'.repeat(40) },
  licenseNotices: [{ path: 'LICENSE', body: 'MIT licence\nCopyright Nessie\nPermission is hereby granted.' }] }
const unslopSource = { repository: 'https://github.com/cursor/plugins',
  commit: 'dbf49813a39c1a5389c5e28cb8e4c1c2379e2454', paths: ['pstack/skills/unslop/SKILL.md'],
  authors: ['Lauren Tan'], license: 'MIT', notices: ['licenses/pstack-LICENSE.txt', 'NOTICE.md'],
  changes: 'Adapted for Nessie. Browser evaluation uses synthetic check evidence.',
  distribution: { repository: 'https://github.com/UnlikeOtherAI/nessie-skills',
    commit: '82233671dc62d2d47540e727f75f93b1c1aeb386' },
  licenseNotices: [{ path: 'licenses/pstack-LICENSE.txt', body: `MIT License

Copyright (c) 2026 Lauren Tan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.` }] }
const classification = skill => skill.origin === 'nessie' ? 'nessie_made'
  : skill.endorsed ? 'nessie_approved' : skill.latestReview?.state === 'clean' ? 'checked' : 'public_unverified'
const skill = (n, name, category) => ({ id: id(n), slug: `skill-${n}`, name, category, categoryId: id(800),
  origin: 'nessie', source: null, defaultLoadMode: null, currentDigest: null, latestReview: null, endorsed: false,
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
  const state = { superAdmin: true, role: 'owner', denied: false, unavailable: false, empty: false, failNext: null,
    calls: [], misses: [],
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
  state.categories = [...new Set(state.skills.map(item => item.category)), 'Authoring', 'Everyday work and planning']
    .map((name, index) => ({ id: id(800 + index), slug: `category-${index}`, name,
      position: index, revision: 0, archivedAt: null }))
  state.skills[0].source = source
  for (const item of state.skills) item.categoryId = state.categories
    .find(category => category.name === item.category).id
  state.skills.push({ ...skill(400, 'Unslop', 'Everyday work and planning'),
    categoryId: state.categories.at(-1).id, defaultLoadMode: 'always', description: 'Keep useful detail and remove filler.',
    origin: 'community', source: unslopSource, currentDigest: 'c'.repeat(64), latestReview: {
      id: id(981), subjectKind: 'skill_bundle', subjectId: id(400), digest: 'c'.repeat(64), scannerVersion: 1,
      rubricVersion: 1, state: 'clean', model: 'synthetic-browser-fixture', units: [], createdAt: date,
      completedAt: date } })
  state.reviewState = 'clean'
  state.agent = { id: id(700), name: 'Research assistant', role: 'Research', status: 'idle', ownerUserId: id(5),
    visibility: 'team', teamId: id(3), systemManaged: false, channelIds: [], todosEnabled: false,
    lastActivityAt: date, createdAt: date, updatedAt: date, systemPrompt: 'Explain findings clearly.' }
  state.policy = { mode: 'all_published', revision: 0, selections: [], unavailableSelections: [] }
  const policy = () => ({ ...state.policy, canEdit: state.agent.executionMode !== 'external_mcp'
    && !state.agent.systemManaged && state.role === 'owner', supported: state.agent.executionMode !== 'external_mcp',
    effective: state.skills.filter(skill => skill.defaultLoadMode
      || state.policy.selections.some(row => row.skillId === skill.id))
      .map(skill => ({ skillId: skill.id, name: skill.name, slug: skill.slug,
        loadMode: state.policy.selections.find(row => row.skillId === skill.id)?.loadMode ?? skill.defaultLoadMode ?? 'available',
        defaultLoadMode: skill.defaultLoadMode,
        inherited: !state.policy.selections.some(row => row.skillId === skill.id),
        classification: classification(skill),
        available: Boolean(skill.publishedReleaseId), releaseId: skill.publishedReleaseId })) })
  const pageMembers = () => ({
    documents: { space: null },
    status: { agentId: state.agent.id, status: 'idle', since: date, activeSubAgents: [], lastActivityAt: date },
    publication: { audiences: [], listing: null, notPublishableReason: 'not_yours_to_edit',
      openVersion: null, origin: null, publishable: false },
    funding: { current: null, version: null, canRevoke: false, options: [] },
  })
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
      if (state.holdPageWrite && /\/pages(?:\/[^/]+)?$/.test(path) && ['POST', 'PATCH'].includes(method)) {
        state.heldPageWrite = true
        await new Promise((resolve) => { state.releasePageWrite = resolve })
        state.heldPageWrite = false
      }
      if (Number(url.searchParams.get('limit')) > 50) return error(400, 'Page size exceeds management contract')
      if (!state.superAdmin || state.denied) return error(403, 'Platform superuser access required')
      if (method !== 'GET' && state.failNext) {
        const failure = state.failNext; state.failNext = null
        return error(failure, failure === 409 ? 'This revision changed.' : 'Invalid document filename.')
      }
      if (path === '/api/platform-skills/import/preview') return send({ commit: body.commit, appsCount: 1,
        skills: [{ slug: 'import-fixture', name: 'Imported guidance', description: 'Use for research.',
          category: 'Authoring', origin: 'community', source }] })
      if (path === '/api/platform-skills/import') {
        if (!state.skills.some(item => item.slug === 'import-fixture')) state.skills.push({
          ...skill(600, 'Imported guidance', 'Authoring'), slug: 'import-fixture', origin: 'community', source,
          categoryId: state.categories.find(item => item.name === 'Authoring').id, publishedReleaseId: null })
        return send({ imported: [{ slug: 'import-fixture', skillId: id(600) }], retained: [] })
      }
      if (path === '/api/platform-skills/categories') {
        if (method === 'POST') {
          const result = { id: id(950 + state.categories.length), slug: `category-${state.categories.length}`,
            position: state.categories.length, revision: 0, archivedAt: null, name: body.name }
          state.categories.push(result); return send(result)
        }
        return paged(state.categories.filter(row => !row.archivedAt), row => row.id)
      }
      if (path.startsWith('/api/platform-skills/categories/')) {
        const category = state.categories.find(row => row.id === path.split('/').at(-1))
        if (!category) return error(404, 'Category not found')
        if (category.revision !== body.revision) return error(409, 'Category changed')
        if (body.archive) {
          const members = state.skills.filter(row => row.categoryId === category.id)
          const target = state.categories.find(row => row.id === body.moveToCategoryId)
          if (members.length && !target) return error(409, 'Choose another category')
          members.forEach(row => { row.categoryId = target.id; row.category = target.name })
          category.archivedAt = date
        } else if (body.name) {
          category.name = body.name
          state.skills.filter(row => row.categoryId === category.id).forEach(row => { row.category = category.name })
        }
        category.revision++; return send(category)
      }
      if (path === '/api/platform-skills') {
        if (method === 'POST') {
          const category = state.categories.find(row => row.id === body.categoryId)
          const result = { ...skill(500, body.name, category.name), ...body, publishedReleaseId: null }
          state.skills.push(result); return send(result)
        }
        const category = url.searchParams.get('category'), categoryId = url.searchParams.get('categoryId')
        const query = url.searchParams.get('query'), status = url.searchParams.get('status')
        return paged((state.empty ? [] : state.skills).filter(item => (!category || item.category === category)
          && (!categoryId || item.categoryId === categoryId)
          && (!query || item.name.toLowerCase().includes(query.toLowerCase()))
          && (!status || Boolean(item.publishedReleaseId) === (status === 'published'))), row => row.id)
      }
      const [, , , skillId, section, pageId, action] = path.split('/')
      const current = state.skills.find((item) => item.id === skillId)
      if (!current) return error(404, 'Skill not found')
      if (section === 'check') {
        const review = { id: id(980), subjectKind: 'skill_bundle', subjectId: current.id, digest: 'a'.repeat(64),
          scannerVersion: 1, rubricVersion: 1, state: state.reviewState, model: 'fixture',
          units: state.reviewState === 'blocked' ? [{ path: 'references/Guide with é.md', state: 'unsafe',
            criterion: 'override' }] : [],
          createdAt: date, completedAt: state.reviewState === 'clean' ? date : null }
        return send(method === 'POST' ? review : { digest: 'a'.repeat(64), review })
      }
      if (section === 'publish') {
        current.publishedReleaseId = id(900); current.revision++
        return send({ releaseId: current.publishedReleaseId })
      }
      if (section === 'unpublish') {
        current.publishedReleaseId = null; current.revision++
        return send({ unpublished: true })
      }
      if (section !== 'pages') {
        if (method === 'PATCH') {
          Object.assign(current, body, { revision: current.revision + 1 })
          if (body.categoryId) current.category = state.categories.find(row => row.id === body.categoryId).name
        }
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
    if (path === `/api/agents/${state.agent.id}/page/skills`) {
      state.calls.push({ path: path + url.search, method, body })
      if (state.denied) return error(404, 'Agent not found')
      if (state.unavailable) return route.fulfill({ status: 503, json: { error: {
        code: 'UOA_AUTHORIZATION_UNAVAILABLE', message: 'UnlikeOtherAI could not verify your access. Please retry.' } } })
      if (state.agent.executionMode === 'external_mcp') return send({ policy: policy() })
      const query = url.searchParams.get('query'), categoryId = url.searchParams.get('categoryId')
      const rows = state.skills.filter(skill => skill.publishedReleaseId
        && (!categoryId || skill.categoryId === categoryId)
        && (!query || skill.name.toLowerCase().includes(query.toLowerCase())))
        .map(skill => ({ ...skill, classification: classification(skill), releaseId: skill.publishedReleaseId }))
      const cursor = url.searchParams.get('cursor'), limit = Number(url.searchParams.get('limit') ?? 20)
      const start = cursor ? rows.findIndex(row => row.id === cursor) + 1 : 0
      const data = rows.slice(start, start + limit), hasMore = start + limit < rows.length
      return send({ policy: policy(), categories: state.categories,
        catalogue: { data, meta: { hasMore, nextCursor: hasMore ? data.at(-1).id : null, prevCursor: null } } })
    }
    if (path.startsWith(`/api/agents/${state.agent.id}/skills`)) {
      state.calls.push({ path: path + url.search, method, body })
      if (state.denied) return error(404, 'Agent not found')
      // What the API answers while the reader's team access cannot be checked.
      if (state.unavailable) return route.fulfill({ status: 503, json: { error: {
        code: 'UOA_AUTHORIZATION_UNAVAILABLE', message: 'UnlikeOtherAI could not verify your access. Please retry.' } } })
      const base = `/api/agents/${state.agent.id}/skills`, suffix = path.slice(base.length)
      if (!suffix) {
        if (method === 'PUT') {
          if (state.failNext) {
            const failure = state.failNext; state.failNext = null; return error(failure, 'Policy changed') }
          state.policy = { ...body, revision: state.policy.revision + 1 }
        }
        return send(policy())
      }
      if (suffix === '/categories') return paged(state.categories, row => row.id)
      if (suffix === '/catalogue') {
        const query = url.searchParams.get('query'), categoryId = url.searchParams.get('categoryId')
        return paged(state.skills.filter(skill => skill.publishedReleaseId
          && (!categoryId || skill.categoryId === categoryId)
          && (!query || skill.name.toLowerCase().includes(query.toLowerCase())))
          .map(skill => ({ ...skill, classification: classification(skill), releaseId: skill.publishedReleaseId })),
        row => row.id)
      }
      const current = state.skills.find(skill => skill.id === suffix.split('/').at(-1))
      if (!current?.publishedReleaseId) return error(404, 'Published skill not found')
      return send({ skillId: current.id, name: current.name, releaseId: current.publishedReleaseId,
        path: url.searchParams.get('path') ?? 'SKILL.md', versionId: id(999), versionNumber: 1,
        contentHash: 'a'.repeat(64), body: `# ${current.name}\n\nUse this skill for clear, useful findings.`,
        references: [], source: current.source, classification: classification(current), offset: 0,
        end: 70, totalCharacters: 70, nextOffset: null })
    }
    let data
    if (['/api/projects', '/api/teams', '/api/channels', '/api/agents', '/api/users', '/api/favorites',
      '/api/presence', '/api/agents/all', '/api/integrations/products', '/api/workflow-runs', '/api/auth/providers',
      '/api/alerts', '/api/mcp/tools', '/api/alerts/presence'].includes(path)) data = []
    if (path === '/api/agents') data = [state.agent]
    if (path === '/api/agents/retired-identities') data = []
    if (path === `/api/agents/${state.agent.id}`) data = state.agent
    const members = pageMembers()
    members.publicationStanding = { publishable: members.publication.publishable,
      notPublishableReason: members.publication.notPublishableReason }
    if (path === `/api/agents/${state.agent.id}/page`) data = agentPageFixture(state.agent, members)
    if (path === `/api/agents/${state.agent.id}/page/live`) data = agentPageLiveFixture(agentPageFixture(state.agent, members))
    for (const [suffix, member] of [['store', 'publication'], ['publish-standing', 'publicationStanding'], ['status', 'status'], ['docs', 'documents'],
      ['model-funding', 'funding']]) {
      if (path === `/api/agents/${state.agent.id}/${suffix}`) data = members[member]
    }
    if (path === '/api/agents/models') data = []
    if (path === '/api/tools') data = []
    if (path === '/api/inference/tiers') data = { referenceCredits: null, residency: 'global', tiers: [] }
    if (path === '/api/inference/model-profiles') data = []
    if (path === '/api/auth/accounts') data = { accounts: [] }
    if (path === '/api/news') data = { articles: [], unreadCount: 0, notificationsMuted: false }
    if (['/api/announcements/banner', '/api/personal-assistant', '/api/hosts/resolve'].includes(path)) data = null
    if (path.startsWith('/api/users/') && path.endsWith('/avatar')) return route.fulfill({ status: 204 })
    if (path === '/api/auth/me' || path === '/api/auth/me/preferences') data = {
      auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
      context: { bootstrapMode: false, organizationId: id(2), teamId: id(3), projectId: id(4), channelId: null },
      session: { issuedAt: date, sessionId: id(9) },
      user: { id: id(5), displayName: 'Fixture', email: 'fixture@example.test', roleIds: [state.role],
        superAdmin: state.superAdmin },
    }
    if (path === '/api/organizations/current') data = { id: id(2), name: 'Fixture', role: 'owner',
      logoAttachmentId: null, stripImageMetadata: true, nameManagedExternally: false, theme: null,
      administration: { status: 'allowed' }, settings: {} }
    if (path === '/api/alerts/summary') data = { assignedWork: { projects: {}, total: 0 },
      knowledge: { projects: {}, total: 0 }, unreadCount: 0 }
    if (path === '/api/direct-messages/unread') data = { items: [] }
    if (path === '/api/threads/activity') data = { items: [], hasMore: false, nextCursor: null, unreadTotal: 0 }
    if (path === '/api/themes') data = { themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'daylight', canManageOrganization: false, canManageTeam: false }
    if (['/api/presence/heartbeat', '/api/push-surfaces/heartbeat'].includes(path)) data = {}
    if (path === '/api/events/stream') return route.fulfill({ body: '', contentType: 'text/event-stream' })
    if (path === '/api/billing/capability') data = { canManageBilling: false }
    if (data === undefined) state.misses.push(`${method} ${path}`)
    return data === undefined ? error(404, 'Endpoint outside this evaluation') : send(data)
  })
  return { state, id }
}
