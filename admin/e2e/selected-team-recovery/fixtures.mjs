import { readFile } from 'node:fs/promises'
import { channels, menuSavedReadFixture, ids } from '../read-cache/menu-fixture.mjs'

export const teamA = '22222222-2222-4222-8222-222222222222'
// Structural scope hints match real bearer claims; only HTTP/provider success admits content.
const jwt = (team) => `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${
  Buffer.from(JSON.stringify({ sub: ids.user, org: ids.org, team, exp: Math.floor(Date.now() / 1000) + 3600 }))
    .toString('base64url')}.synthetic-fixture-signature`
export const tokenB = jwt(ids.team)
export const tokenA = jwt(teamA)
export const cookieName = 'selected-team-fixture-source'
export const label = (team) => team === teamA ? 'Proved A project' : 'Selected B project'
const credits = JSON.parse(await readFile(new URL(
  '../../../packages/billing-statement-protocol/fixtures/billing-credits-v1.example.json', import.meta.url)))
const at = '2026-10-16T12:00:00.000Z'
export const externalOrg = 'uoa-fixture-org'
export const externalA = 'uoa-source-A'
export const externalB = 'uoa-selected-B'
export const me = (team, owner = false) => ({
  auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
  context: { bootstrapMode: false, organizationId: ids.org, projectId: ids.project, teamId: team },
  uoaTeams: [
    { organizationId: externalOrg, teamId: externalA, label: 'Source A', orgName: 'Fixture organisation', active: team === teamA },
    { organizationId: externalOrg, teamId: externalB, label: 'Selected B', orgName: 'Fixture organisation', active: team !== teamA },
  ],
  memberships: [{ organizationId: ids.org, organizationName: 'Fixture organisation', role: owner ? 'owner' : 'member',
    projects: [{ projectId: ids.project, projectName: 'Fixture project', teams: [
      { teamId: ids.team, teamName: 'Selected B', organizationWide: true },
      { teamId: 'local-only-ghost', teamName: 'Local-only ghost', organizationWide: true },
    ] }] }],
  session: { issuedAt: at, sessionId: `fixture-${team}` },
  user: { id: ids.user, displayName: 'Fixture reader', email: 'fixture@example.test',
    roleIds: [owner ? 'owner' : 'member'], superAdmin: false, preferences: { navigationStyle: 'tree' } },
})
const deferred = () => {
  let release
  const promise = new Promise((done) => { release = done })
  return { promise, release }
}

/** Strict HTTP boundary around the existing app; never grants a content generation. */
export const recoveryFixture = ({ doorways = false } = {}) => {
  const base = menuSavedReadFixture()
  const calls = []
  let denied = false
  let generic401 = false
  let preferences = { navigationStyle: 'tree' }
  let outcome = 200
  let renewal = null
  let late = null
  let lateEntered = null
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
    if (request.method() === 'GET') {
      if (path === '/api/v1/integrations/mandatory-actions' || path === '/api/v1/agents/retired-identities') return json([])
      if (path === '/api/v1/messaging/channels/locked') return json([])
      if (channels.some(channel => path === `/api/v1/identity/channels/${channel.id}/supervision`)) {
        return json({ readableBySupervisors: false, guidanceForYou: false })
      }
      if (channels.some(channel => path === `/api/v1/agents/threads/${channel.defaultThreadId}/waiting-card`)) {
        return json({ card: null })
      }
      if (path === `/api/v1/identity/teams/${team}/archive/access`) return json({ visible: false, canArchive: false })
      if (path === '/api/v1/billing-platform/billing/access') return json({
        schema_version: 1, generated_at: at,
        subject: { product: 'nessie', organisation_id: ids.org, team_id: team, user_id: ids.user },
        can_manage_billing: false, access: { allowed: true, status: 'paid', deadline: null },
        consumables: { available: true },
      })
    }
    if (doorways && path === '/api/auth/session' && request.method() === 'POST'
      && request.postDataJSON()?.expectedTeam?.teamId === externalA) {
      return error(route, 409, 'TEAM_SESSION_OWN_TEAM')
    }
    if (path === '/api/v1/identity/brand/logo' && request.method() === 'GET') return error(route, 404, 'BRAND_LOGO_NOT_FOUND')
    if (path === '/api/auth/me' && request.method() === 'GET') {
      if (denied && team !== teamA) return error(route, 401, generic401 ? undefined : 'REFRESH_REAUTH_REQUIRED')
      return json({ ...me(team, doorways), user: { ...me(team, doorways).user, preferences } })
    }
    if (path === '/api/auth/me/preferences' && request.method() === 'PATCH') {
      preferences = { ...preferences, ...request.postDataJSON() }
      return json({ ...me(team, doorways), user: { ...me(team, doorways).user, preferences } })
    }
    if (path === '/api/v1/billing-platform/billing/credits' && request.method() === 'GET') return json({ ...credits,
      storefront: { ...credits.storefront, identifier: 'nessie' },
      subject: { ...credits.subject, user_id: ids.user, organisation_id: ids.org, team_id: team },
    })
    if (doorways && path === '/api/auth/uoa/team' && request.method() === 'POST') {
      call.body = request.postDataJSON()
      return json({ token: tokenA, me: me(teamA, true) })
    }
    if (doorways && path === '/api/v1/workflows/workflow-runs' && request.method() === 'GET'
      && url.searchParams.get('status') === 'failed') return json([])
    if (doorways && path === '/api/hosts/address' && request.method() === 'GET'
      && [ids.team, teamA, externalA, externalB].includes(url.searchParams.get('teamId'))) return json({ url: null })
    if (doorways && path === '/api/auth/providers') return json([{ providerId: 'uoa', type: 'uoa',
      label: 'UnlikeOtherAI', enabled: true, configured: true }])
    if (doorways && path === '/api/v1/identity/organizations/current') return json({ id: ids.org, name: 'Fixture organisation',
      role: 'owner', nameManagedExternally: true, logoAttachmentId: null, theme: null,
      administration: { status: 'allowed' } })
    if (doorways && path === '/api/v1/identity/teams') return json([{
      id: ids.team, name: 'Flagged bound B', projectId: ids.project, projectIds: [ids.project],
      organizationWide: true, externallyManaged: true, viewerIsMember: true, memberCount: 1,
      callProvider: 'jitsi', callProviderAvailability: { jitsi: true, google_meet: false, microsoft_teams: false },
      createdAt: at,
    }])
    // The page helper's availability, read on every admitted screen; off here.
    if (path === '/api/site-agent/pilot' && request.method() === 'GET') return json({ enabled: false, canTeach: false })
    if (path === '/api/auth/refresh' && request.method() === 'POST') {
      if (renewal) await renewal.promise
      call.settled = true
      // Simulates the already-rotated HTTP-only source credential on a later proof failure.
      const headers = { 'set-cookie': outcome === 401 ? `${cookieName}=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/`
        : `${cookieName}=rotated-A; HttpOnly; SameSite=Lax; Path=/` }
      if (outcome !== 200) return route.fulfill({ status: outcome, headers,
        json: { error: { code: outcome === 503 ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'REFRESH_REAUTH_REQUIRED',
          message: 'Source proof unavailable' } } })
      return route.fulfill({ headers, json: { data: { token: tokenA, me: me(teamA, doorways) } } })
    }
    if (path === '/api/v1/tasks/projects' || path === '/api/v1/tasks/projects/directory') {
      // Only the already-started authorized read may finish late; new B reads are refused.
      if (denied && team !== teamA) return error(route, 403, 'UOA_SELECTED_TEAM_REQUIRED')
      if (team !== teamA && late && call.cursor) {
        call.authorizedBeforeDenial = true
        lateEntered.release()
        await late.promise
      }
      if (team === teamA && holdA) { const gate = deferred(); pendingA.push(gate); await gate.promise }
      const project = { id: ids.project, organizationId: ids.org, name: label(team), description: 'Fixture product work',
        visibility: 'public', avatarEmoji: null, avatarAttachmentId: null, memberCount: 1, createdAt: at }
      if (path === '/api/v1/tasks/projects') return json([project])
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
    holdLate: () => { late = deferred(); lateEntered = deferred() },
    waitForLate: () => lateEntered.promise,
    releaseLate: () => late?.release(),
    holdRenewal: (status = 200) => { outcome = status; renewal = deferred() },
    releaseRenewal: () => { renewal?.release(); renewal = null },
    holdA: () => { holdA = true },
    releaseA: () => { holdA = false; pendingA.splice(0).forEach((gate) => gate.release()) },
  }
}
