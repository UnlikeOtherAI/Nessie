// Keep the installed app and the browser on the same synthetic agent and document.
// Only the conflict test supplies a promise to hold and reject the first save.
export function createAgentDetailFixtures(fixtures, initial = {}, rejectSave) {
  const id = fixtures.agent.id
  const path = '/api/v1/agents/' + id
  const doc = fixtures.page
  const latest = { id: '72000000-0000-4000-8000-000000000009', versionNumber: 3, pageId: doc.id,
    body: fixtures.body, createdAt: doc.createdAt, authorType: 'user', authorId: doc.createdBy }
  const writes = []
  const reads = []
  const documentWrites = []
  const updated = 'The team revised this document.'
  const permissions = { allowed: true }
  const record = { defaultRunCreditCap: null, effort: 'medium', modelTier: 'medium',
    systemManaged: false, systemPrompt: 'Illustrate the brief', toolPolicy: {}, ...initial, ...fixtures.agent }
  let revision = doc.revision
  const respond = route => {
    const request = route.request()
    const url = new URL(request.url())
    const p = url.pathname
    const ok = data => route.fulfill({ json: { data, meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    if (p === path && ['GET', 'PUT'].includes(request.method())) {
      if (request.method() === 'PUT') {
        writes.push(request.postDataJSON())
        const change = request.postDataJSON()
        Object.assign(record, change)
        for (const key of ['name', 'role']) if (key in change) fixtures.agent[key] = change[key]
      }
      return ok({ ...record, teamId: fixtures.teamId, organizationId: fixtures.organizationId })
    }
    if (p === path + '/docs') return ok({ core: { state: 'active' }, space: { canRead: permissions.allowed, id: doc.spaceId },
      coreDocuments: [{ markdown: 'Illustrate the brief', role: 'identity' },
        { markdown: 'Always label the colours', role: 'working_rules' }] })
    if (p.startsWith('/api/v1/knowledge/')) reads.push(p)
    if (p === '/api/v1/knowledge/spaces/' + doc.spaceId) return ok({ ...doc, id: doc.spaceId, name: 'Studio',
      canWrite: true, ownerAgentId: id, canManageAccess: true, memberUserIds: [], memberAgentIds: [] })
    if (p === '/api/v1/knowledge/pages/' + doc.id) {
      if (request.method() === 'PATCH') {
        documentWrites.push([request.headers()['if-match'], request.postDataJSON().body])
        if (rejectSave) {
          return rejectSave.then(() => route.fulfill({
            status: 409, json: { error: { code: 'KNOWLEDGE_PAGE_REVISION_CONFLICT',
              message: 'This document has changed.', details: { currentRevision: 2 } } },
          }))
        }
        const body = request.postDataJSON()
        doc.title = body.title
        latest.body = body.body
        revision++
      }
      return ok(rejectSave && documentWrites.length ? { ...doc, revision: 2, latestVersion: { ...latest, body: updated } }
        : { ...doc, revision, latestVersion: latest })
    }
    if (p === '/api/v1/knowledge/pages/' + doc.id + '/versions') return ok([latest])
    if (p === '/api/v1/agents/recruits/agents/' + id + '/setup') return ok({ items: [], recruitKey: null })
    if (p === path + '/run-failures') return ok({ failures: [] })
    if (p === path + '/skills') return ok({ canEdit: true, effective: [], mode: 'all_published', revision: 1,
      selections: [], supported: true, unavailableSelections: [] })
    if (p === path + '/communications') return ok({ items: [] })
    if (p === path + '/memory') return ok({ enabled: false, canChange: true, refusal: null,
      connection: { configured: false, identityReady: false, service: 'remember.ninja' } })
    if (p === path + '/memories') return ok({ records: [], scope: url.searchParams.get('scope'), nextOffset: null,
      retrieval: 'list', card: null })
    if (p === path + '/activity') return ok({ currentRun: null, recentToolCalls: [] })
    if (p === path + '/specialists' || p === path + '/specialist-team') return ok({ agentId: id, rootAgentId: id,
      rootRunId: null, assignments: [], canEdit: true, edges: [], jobs: [], nodes: [], truncated: false })
    if (p === path + '/store') return ok({ publishable: false, listing: null, origin: null })
    if (p === '/api/v1/identity/accounts/access-check-capability') return ok({ allowed: false })
    if (p === '/api/v1/comms/agents/' + id + '/mailbox') return ok(null)
    if (p === '/api/v1/comms/agents/' + id + '/clients-channels') return ok({ channels: [] })
    if (p.startsWith('/api/v1/workflows/agents/' + id + '/')) return ok([])
    if (['/status', '/mailbox'].includes(p.slice(path.length)) && p.startsWith(path)) return ok(null)
    if (['/children', '/conversations', '/todo-items', '/skills/catalogue', '/skills/categories']
      .some(suffix => p === path + suffix)) return ok([])
  }
  return { respond, writes, reads, documentWrites, permissions, updated }
}
