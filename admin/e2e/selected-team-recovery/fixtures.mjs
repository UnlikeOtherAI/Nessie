import { menuSavedReadFixture, ids } from '../read-cache/menu-fixture.mjs'

export const teamA = '22222222-2222-4222-8222-222222222222'
export const tokenB = 'selected-team-renewable-B'
export const tokenA = 'selected-team-canonical-A'
export const cookieName = 'selected-team-fixture-source'
export const label = (team) => team === teamA ? 'Proved A project' : 'Selected B project'
const at = '2026-10-16T12:00:00.000Z'
export const me = (team) => ({
  auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
  context: { bootstrapMode: false, organizationId: ids.org, projectId: ids.project, teamId: team },
  session: { issuedAt: at, sessionId: `fixture-${team}` },
  user: { id: ids.user, displayName: 'Fixture reader', email: 'fixture@example.test',
    roleIds: ['member'], superAdmin: false, preferences: { navigationStyle: 'tree' } },
})
const deferred = () => {
  let release
  const promise = new Promise((done) => { release = done })
  return { promise, release }
}

/** Strict HTTP boundary around the existing app; never grants a content generation. */
export const recoveryFixture = () => {
  const base = menuSavedReadFixture()
  const calls = []
  let denied = false
  let generic401 = false
  let outcome = 200
  let renewal = null
  let late = null
  let holdA = false
  const pendingA = []
  const error = (route, status, code) => route.fulfill({ status, json: { error: { ...(code ? { code } : {}), message: code ?? 'Authentication required' } } })
  const respond = async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const token = request.headers().authorization?.replace(/^Bearer /u, '')
    const team = token === tokenA ? teamA : ids.team
    const call = { method: request.method(), path, team, cursor: url.searchParams.get('cursor'), settled: false }
    calls.push(call)
    const json = (data) => { call.settled = true; return route.fulfill({ json: { data } }) }
    if (path === '/api/auth/me' && request.method() === 'GET') {
      if (denied && team !== teamA) return error(route, 401, generic401 ? undefined : 'REFRESH_REAUTH_REQUIRED')
      return json(me(team))
    }
    if (path === '/api/auth/refresh' && request.method() === 'POST') {
      if (renewal) await renewal.promise
      call.settled = true
      // Simulates the already-rotated HTTP-only source credential on a later proof failure.
      const headers = { 'set-cookie': outcome === 401 ? `${cookieName}=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/`
        : `${cookieName}=rotated-A; HttpOnly; SameSite=Lax; Path=/` }
      if (outcome !== 200) return route.fulfill({ status: outcome, headers,
        json: { error: { code: outcome === 503 ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'REFRESH_REAUTH_REQUIRED',
          message: 'Source proof unavailable' } } })
      return route.fulfill({ headers, json: { data: { token: tokenA, me: me(teamA) } } })
    }
    if (path === '/api/projects' || path === '/api/projects/directory') {
      // Only the already-started authorized read may finish late; new B reads are refused.
      if (denied && team !== teamA) return error(route, 403, 'UOA_SELECTED_TEAM_REQUIRED')
      if (team !== teamA && late && call.cursor) await late.promise
      if (team === teamA && holdA) { const gate = deferred(); pendingA.push(gate); await gate.promise }
      const project = { id: ids.project, organizationId: ids.org, name: label(team), description: 'Fixture product work',
        visibility: 'public', avatarEmoji: null, avatarAttachmentId: null, memberCount: 1, createdAt: at }
      if (path === '/api/projects') return json([project])
      const data = [{ access: 'full', id: project.id, name: project.name, description: project.description,
        visibility: project.visibility, project, viewerIsMember: true, members: [] }]
      call.settled = true
      return route.fulfill({ json: { data, meta: { hasMore: !call.cursor,
        nextCursor: call.cursor ? null : 'next', prevCursor: call.cursor ? 'next' : null, total: 2 } } })
    }
    return base.respond(route)
  }
  return { respond, calls, unexpected: base.unexpected,
    deny: (generic = false) => { denied = true; generic401 = generic },
    holdLate: () => { late = deferred() },
    releaseLate: () => late?.release(),
    holdRenewal: (status = 200) => { outcome = status; renewal = deferred() },
    releaseRenewal: () => { renewal?.release(); renewal = null },
    holdA: () => { holdA = true },
    releaseA: () => { holdA = false; pendingA.splice(0).forEach((gate) => gate.release()) },
  }
}
