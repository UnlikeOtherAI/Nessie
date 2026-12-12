import { installTransport as installShellTransport } from '../platform-skills/transport.mjs'

export const installTransport = async (context) => {
  const { state, id } = await installShellTransport(context)
  const date = '2026-10-13T10:00:00Z'
  const fields = { displayName: 'Public guide', shortDescription: 'Read project information.',
    longDescription: 'Read and summarize project information.', description: 'Read project information.',
    vendor: 'Example publisher', primaryCategory: 'productivity', categories: ['productivity'], tags: [], aliases: [],
    websiteUrl: 'https://example.test', documentationUrl: null, repositoryUrl: null }
  state.app = { ...fields, id: id(100), slug: 'public-guide', name: 'public-guide', iconUrl: null,
    trustLevel: 'verified', classification: 'public_unverified', distribution: 'remote', authMethod: 'none',
    appSource: 'mcp_registry', featured: false, featuredOrder: null, toolCount: 1, resourceCount: 0, promptCount: 0,
    managedByIntegration: false, locked: false, connectionCount: 0, state: 'available', canEditTransport: false,
    canCurate: true, canLock: false, locks: [], lockScopes: [], setupSurface: null,
    capabilities: { tools: [{ name: 'read_project', description: 'Read a project.' }] },
    connections: [], agentsWithAccess: [] }
  state.curation = { appId: state.app.id, revision: 0, fields, classification: 'public_unverified',
    review: null, reviewCurrent: false, candidate: null }
  state.finishCheck = (result = 'clean', units = []) => {
    state.curation.candidate.review.state = result
    state.curation.candidate.review.completedAt = date
    state.curation.candidate.review.units = units
    state.curation.candidate.reviewCurrent = true
    state.curation.candidate.canApply = result === 'clean'
  }
  await context.route('**/api/v1/integrations/apps**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname
    const method = request.method(), body = request.postDataJSON()
    const send = (data) => route.fulfill({ json: { data } })
    const error = (status) => route.fulfill({ status, json: { error: { code: 'EVALUATION',
      message: status === 409 ? 'Someone changed this since you opened it.' : 'Platform superuser access required' } } })
    if (path.includes('/curation')) {
      state.calls.push({ path, method, body })
      if (!state.superAdmin || state.denied) return error(403)
      if (method === 'GET') return send(state.curation)
      if (state.failNext) { const status = state.failNext; state.failNext = null; return error(status) }
      if (body.revision !== state.curation.revision) return error(409)
      if (path.endsWith('/apply')) {
        const candidate = state.curation.candidate
        if (!candidate?.canApply) return error(409)
        Object.assign(state.app, candidate.fields, { classification: candidate.classification })
        Object.assign(state.curation, { fields: candidate.fields, classification: candidate.classification,
          candidate: null, revision: state.curation.revision + 1 })
        return send(state.curation)
      }
      const { classification, ...next } = body
      delete next.revision
      const check = path.endsWith('/check') || classification === 'checked'
      const review = check ? { id: id(200 + state.curation.revision), subjectId: state.app.id,
        subjectKind: 'mcp_app', digest: 'a'.repeat(64), scannerVersion: 1, rubricVersion: 1, state: 'pending',
        units: [], model: null, createdAt: date, completedAt: null } : null
      state.curation.revision++
      state.curation.candidate = { id: id(300 + state.curation.revision), revision: state.curation.revision,
        fields: next, classification, review, reviewCurrent: Boolean(review),
        canApply: !check && JSON.stringify(next) === JSON.stringify(state.curation.fields) }
      return send(state.curation)
    }
    if (path === `/api/v1/integrations/apps/${state.app.slug}`) return send({ ...state.app, canCurate: state.superAdmin })
    if (path === '/api/v1/integrations/apps') return send({ items: [state.app], categories: [], total: 1, hasMore: false, nextOffset: null })
    return error(404)
  })
  return state
}
