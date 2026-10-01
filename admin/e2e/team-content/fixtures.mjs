import { channels, createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'

const uuid = (n) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`
export const teams = ['A', 'B'].map((name, index) => ({
  name, id: uuid(index + 1), projectId: uuid(index + 3), channelId: uuid(index + 5), threadId: uuid(index + 7),
}))
const timestamp = new Date().toISOString()

/** Product HTTP is controlled here; the real session coordinator and team picker are unchanged. */
export const createTeamContentFixture = () => {
  const fallback = createReadCacheFixtures({ navigationStyle: 'classic' })
  let selected = teams[0]
  let sessionId = uuid(9)
  let nextSession = 19
  let generation = 0
  const sessions = new Map()
  const holdResponse = () => {
    let started, release
    const held = new Promise((resolve) => { started = resolve })
    const barrier = new Promise((resolve) => { release = resolve })
    return { held, barrier, started, release }
  }
  let hold = holdResponse()
  const switches = []
  const token = (team) => {
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const value = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
      sub: ids.user, org: ids.org, proj: team.projectId, team: team.id, sid: sessionId, sg: String(generation),
    })}.presentation-fixture`
    sessions.set(value, { team, sessionId, generation })
    return value
  }
  const me = (team, originalSession = sessionId) => ({
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
    context: { bootstrapMode: false, organizationId: ids.org, projectId: team.projectId, teamId: team.id },
    session: { issuedAt: timestamp, expiresAt: '2050-01-01T00:00:00.000Z', sessionId: originalSession },
    user: {
      id: ids.user, displayName: 'Reader', email: 'reader@example.test', roleIds: ['owner'], superAdmin: false,
      preferences: { navigationStyle: 'classic' },
    },
    memberships: [{
      organizationId: ids.org, organizationName: 'Shared organisation', role: 'owner',
      projects: teams.map((row) => ({
        projectId: row.projectId, projectName: `Project ${row.name}`, role: 'owner',
        teams: [{ teamId: row.id, teamName: `Team ${row.name}`, role: 'owner' }],
      })),
    }],
  })
  const respond = async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const source = sessions.get(request.headers().authorization?.replace(/^Bearer /, ''))
    const team = source?.team
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/auth/accounts') return json({ accounts: [] })
    if (path === '/api/auth/refresh') return json({ token: token(selected), me: me(selected) })
    if (!source || source.sessionId !== sessionId || source.generation !== generation || team !== selected) {
      return route.fulfill({ status: 401, json: { error: { message: 'Retired fixture session' } } })
    }
    if (path === '/api/auth/me') return json(me(team, source.sessionId))
    if (path === '/api/auth/switch-context') {
      const input = request.postDataJSON()
      const target = teams.find((row) => input.organizationId === ids.org
        && input.teamId === row.id && input.projectId === row.projectId)
      if (!target) return route.fulfill({ status: 403, json: { error: { message: 'Unknown fixture team' } } })
      selected = target
      generation += 1
      switches.push(target.name)
      return json({ token: token(target), me: me(target) })
    }
    if (path === '/api/held-team-content') {
      const original = hold
      original.started()
      await original.barrier
      return json({ privateBody: 'RETIRED_A_RESPONSE' })
    }
    if (path === '/api/projects') return json([{
      id: team.projectId, organizationId: ids.org, name: `Project ${team.name}`, avatarEmoji: null,
      avatarAttachmentId: null, memberCount: 1, channelCount: 1, teamCount: 1, createdAt: timestamp,
    }])
    if (path === '/api/teams') return json([{
      id: team.id, name: `Team ${team.name}`, projectId: team.projectId, projectIds: [team.projectId],
      memberCount: 1, callProvider: 'jitsi', createdAt: timestamp,
    }])
    if (path === '/api/channels' || path === `/api/channels/${team.channelId}`) {
      const row = { ...channels[0], id: team.channelId, defaultThreadId: team.threadId,
        label: `Room ${team.name}`, projectId: team.projectId, projectName: `Project ${team.name}`,
        teamId: team.id, teamName: `Team ${team.name}` }
      return json(path === '/api/channels' ? [row] : row)
    }
    if (path.startsWith('/api/channels/') && !path.endsWith('/stream')) {
      return route.fulfill({ status: 404, json: { error: { message: 'Room outside fixture team' } } })
    }
    if (path.endsWith('/messages') && !path.includes(team.threadId)) {
      return route.fulfill({ status: 404, json: { error: { message: 'Thread outside fixture team' } } })
    }
    if (path.endsWith('/messages')) return route.fulfill({ json: {
      data: [{ id: uuid(team.name === 'A' ? 10 : 11), threadId: team.threadId, role: 'user', userId: ids.user,
        content: `Private ${team.name} message`, createdAt: timestamp, reactions: [], agentId: null, rootMessageId: null }],
      meta: { hasMore: false, nextCursor: null, prevCursor: null },
    } })
    if (['/api/agents', '/api/favorites', '/api/users'].includes(path)) return json([])
    return fallback.respond(route)
  }
  return {
    respond, get held() { return hold.held }, release: () => hold.release(), switches, initialToken: token(selected),
    holdAgain: () => { hold = holdResponse() },
    replaceSession: (kind) => {
      if (kind === 'sid') sessionId = uuid(++nextSession)
      else if (kind === 'generation') generation += 1
      else throw new Error('Unknown fixture retirement')
    },
  }
}
