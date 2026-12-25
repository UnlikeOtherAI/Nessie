// The installed app and bridge tests use the same editable, in-memory library.
// A workflow can be imported and opened without installing it in a real channel.
export function createNativeWorkflowLibrary(initial = []) {
  const path = '/api/v1/workflows'
  const templates = [...initial]
  const library = { templates, canManage: true, respond }
  function respond(route) {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const reply = data => route.fulfill({ json: { data, ...(Array.isArray(data) ? {
      meta: { total: data.length, nextCursor: null, prevCursor: null, hasMore: false },
    } : {}) } })
    if (request.method() === 'POST') {
      if (pathname === path + '/v2/workflow_capabilities_list') {
        return reply({ schemaVersion: 2, canManage: library.canManage })
      }
      if (pathname === path + '/v2/workflow_list' && library.canManage) return reply([])
    }
    const existing = templates.find(template => pathname === path + '/' + template.id)
    if (request.method() === 'GET') {
      if (pathname === path) return reply(templates)
      if (existing) return reply(existing)
      if (templates.some(template => pathname === path + '/' + template.id + '/step-samples')) return reply(null)
      if (['/workflow-installations', '/workflow-runs', '/triggers'].some(suffix => pathname === path + suffix)) {
        return reply([])
      }
    }
    if (existing && request.method() === 'PUT') {
      const expected = request.headers()['if-match']
      const current = String(existing.version)
      if (expected !== undefined && expected !== current && expected !== '"' + current + '"') {
        return route.fulfill({ status: 409, json: { error: {
          code: 'WORKFLOW_TEMPLATE_VERSION_CONFLICT', message: 'This workflow changed since you started editing',
          details: { currentRevision: existing.version },
        } } })
      }
      const { name, graph, description, triggers } = request.postDataJSON()
      Object.assign(existing, { name, graph, description, triggers,
        version: existing.version + 1, updatedAt: new Date().toISOString() })
      return reply(existing)
    }
    if (pathname !== path || request.method() !== 'POST') return
    const { name, description, graph, triggers } = request.postDataJSON()
    const timestamp = new Date().toISOString()
    const created = {
      id: 'f6218ac2-0000-4000-8000-' + String(templates.length + 1).padStart(12, '0'),
      name, description, graph, triggers, version: 1, createdAt: timestamp, updatedAt: timestamp,
      installationSummary: { total: 0, active: 0 },
    }
    templates.push(created)
    return reply(created)
  }
  return library
}
