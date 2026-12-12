import { createTabletNavigationFixtures } from '../navigation/tablet-sidebar-fixtures.mjs'

export const createAppearanceFixture = async () => {
  const base = createTabletNavigationFixtures()
  let snapshot
  await base.respond({ fulfill: options => { snapshot = (options.json ?? JSON.parse(options.body)).data } }, {
    url: () => 'http://localhost/api/auth/me', method: () => 'GET', headers: () => ({}),
    postData: () => null, postDataJSON: () => null,
  })
  const teamId = snapshot.context.teamId
  const projectId = '12345678-1234-4234-8234-123456789012'
  const project = { id: projectId, name: 'Website launch', organizationId: snapshot.context.organizationId,
    teamId, createdAt: '2026-11-07T00:00:00.000Z', memberCount: 1, avatarEmoji: null, avatarAttachmentId: null }
  const preferences = [{}, {}]
  const state = { user: 0, teamId, failSave: false, superAdmin: false, projects: [project], writes: [] }
  const me = () => ({ ...snapshot, context: { ...snapshot.context, teamId: state.teamId }, user: { ...snapshot.user,
    id: state.user ? '66666666-6666-4666-8666-666666666667' : snapshot.user.id,
    superAdmin: state.superAdmin, preferences: { ...preferences[state.user] } } })
  return { state, teamId, projectId, preferences, respond: (route, request) => {
    const path = new URL(request.url()).pathname
    const json = data => route.fulfill({ json: { data } })
    if (path === '/api/auth/me') return json(me())
    if (path === '/api/auth/me/navigation-sections') {
      const body = request.postDataJSON()
      state.writes.push(body)
      if (state.failSave) return route.fulfill({ status: 503,
        json: { error: { code: 'UNAVAILABLE', message: 'Save unavailable' } } })
      preferences[state.user].navigationSections = { ...preferences[state.user].navigationSections,
        [body.teamId]: body.order }
      return json(me())
    }
    if (path === '/api/auth/me/preferences') {
      Object.assign(preferences[state.user], request.postDataJSON()); return json(me())
    }
    if (path === '/api/v1/tasks/projects') return json(state.teamId === teamId ? state.projects : [])
    if (path.endsWith('/boards') || path.endsWith('/iterations')) return json([])
    if (path.endsWith('/members') || path === '/api/v1/tasks' || path === '/api/v1/integrations/dashboards'
      || path === '/api/v1/knowledge/recent-pages') return json([])
    if (path === '/api/v1/identity/statuses') return json([])
    if (path === '/api/v1/identity/push-surfaces/heartbeat') return json({ ok: true })
    return base.respond(route, request)
  } }
}
