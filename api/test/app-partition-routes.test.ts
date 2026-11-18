import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'

/**
 * Two apps, one sign-in, at the routes that read the API's shared cookies or
 * move a session between teams (docs/standards/team-hosts.md, "Two apps, one
 * sign-in"): the other app's sign-in is not renewed, listed, switched or used
 * to accept an invitation here, in both directions. Against Postgres.
 */
const FAMILY = 'https://family.nessie.test'
const WORK = 'https://nessie.test'
process.env.NESSIE_FAMILY_ORIGIN = FAMILY
process.env.UOA_DOMAIN ??= 'api.example.test'
process.env.UOA_CONFIG_URL ??= 'https://api.example.test/api/auth/sso/config'
process.env.UOA_JWKS_URL ??= 'https://api.example.test/.well-known/jwks.json'
process.env.UOA_REDIRECT_URL ??= `${WORK}/login`
process.env.UOA_CONFIG_JWT_KID ??= 'test-kid'
process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 ??= Buffer.from('not-a-real-key').toString('base64')
process.env.UOA_CLIENT_SECRET ??= 'test-client-secret'

const { writeTeamInterface } = await import('@nessie/team-admin')
const { issueSessionToken, verifySessionToken } = await import('../src/auth/session.js')
const { registerAuthRefreshRoute } = await import('../src/routes/auth-refresh.js')
const { registerAuthUoaTeamRoute } = await import('../src/routes/auth-uoa-team.js')
const { registerTeamInvitationAcceptanceRoute } = await import('../src/routes/team-invitations.js')
const { createSessionIssuers } = await import('../src/services/session-issuers.js')
const { hashRefreshToken, issueRefreshToken } = await import('../src/services/refresh-token.js')
const { readSignedInAccounts } = await import('../src/services/signed-in-accounts.js')
const { sendTeamInvitation } = await import('../src/services/supervised-team-invitation.js')

const DATABASE = process.env.DATABASE_URL
const dbTest = DATABASE ? test : test.skip
const prisma = DATABASE ? new PrismaClient() : (null as unknown as PrismaClient)
const SECRET = 'synthetic-partition-routes-secret'
type App = 'work' | 'family'
const other = (app: App): App => (app === 'family' ? 'work' : 'family')
const originOf = (app: App) => (app === 'family' ? FAMILY : WORK)

/** One person in a work team and a family, each with its own project, in a local organisation. */
const world = async () => {
  const suffix = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { displayName: 'Sam', email: `routes-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `routes-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  const teams = {} as Record<App, { id: string; projectId: string }>
  for (const app of ['work', 'family'] as const) {
    const project = await prisma.project.create({ data: { name: `${app}-${suffix}`, organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: `${app}-${suffix}`, projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
    if (app === 'family') await writeTeamInterface(prisma, { teamId: team.id, interface: 'family', updatedByUserId: user.id })
    teams[app] = { id: team.id, projectId: project.id }
  }
  // A signed-in session of each app, each with its own refresh family.
  const signIns = {} as Record<App, { sessionId: string; rawToken: string }>
  for (const app of ['work', 'family'] as const) {
    const sessionId = randomUUID()
    await prisma.authSession.create({ data: { id: sessionId, userId: user.id, appInterface: app } })
    const issued = await issueRefreshToken(prisma, { userId: user.id, organizationId: organization.id, sessionId,
      providerId: 'local', providerType: 'local-bootstrap', ttlSeconds: 3600 })
    signIns[app] = { sessionId, rawToken: issued.rawToken }
  }
  return { organization, signIns, teams, user }
}

const routeDeps = () => {
  const issuers = createSessionIssuers({ authSecret: SECRET, defaultProviderType: 'local-bootstrap', prisma,
    tokenTtlSeconds: 3600 })
  return {
    prisma, authSecret: SECRET, encryptionKeyRing: SECRET, siteAgentFrameOrigin: 'https://frame.nessie.test',
    allowedCorsOrigins: new Set([FAMILY, WORK]), teamHostBaseDomain: undefined,
    parseHeaderValue: (value: string | undefined) => value,
    rateLimiter: { guard: async () => ({ allowed: true }) },
    config: { mode: 'local', auth: { refreshTokenTtlSeconds: 3600, autoRedirectToSso: false },
      automaticMembership: { enabled: false },
      api: { rateLimit: { refreshIp: { max: 100, windowMs: 60000 }, refreshAccount: { max: 100, windowMs: 60000 } } } },
    getAuthorizationToken: (request: { headers: { authorization?: string } }) =>
      request.headers.authorization?.replace(/^Bearer /, '') ?? null,
    ...issuers,
  }
}

dbTest('a refresh at the other app’s address finds no sign-in, and leaves that sign-in alone', async (t) => {
  const { signIns, teams } = await world()
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  registerAuthRefreshRoute(app, routeDeps() as never)
  for (const signedIn of ['work', 'family'] as const) {
    const { rawToken } = signIns[signedIn]
    const away = await app.inject({ method: 'POST', url: '/api/auth/refresh', payload: {},
      headers: { origin: originOf(other(signedIn)), cookie: `nessie_refresh=${rawToken}` } })
    assert.equal(away.statusCode, 401, away.body)
    assert.equal(away.json().error.code, 'NO_REFRESH_TOKEN')
    assert.equal(away.headers['set-cookie'], undefined, 'the cookie is neither rotated nor cleared')
    const row = await prisma.refreshToken.findUniqueOrThrow({ where: { tokenHash: hashRefreshToken(rawToken) } })
    assert.equal(row.revokedAt, null, 'still signed in where it belongs')

    const home = await app.inject({ method: 'POST', url: '/api/auth/refresh', payload: {},
      headers: { origin: originOf(signedIn), cookie: `nessie_refresh=${rawToken}` } })
    assert.equal(home.statusCode, 200, home.body)
    const verified = await verifySessionToken(home.json().data.token, SECRET)
    assert.ok(verified.ok)
    assert.equal(verified.claims.app, signedIn, 'a renewal keeps its app')
    assert.equal(verified.claims.team, teams[signedIn].id, 'and lands in a team of that app')
  }
})

dbTest('the accounts a browser holds are listed only at their own app’s address, with their own app’s teams', async () => {
  const { signIns, teams } = await world()
  const cookies = (['work', 'family'] as const).map((app) => ({ rawToken: signIns[app].rawToken, slot: null }))
  for (const here of ['work', 'family'] as const) {
    const { accounts } = await readSignedInAccounts(prisma, cookies, { here })
    assert.equal(accounts.length, 1, here)
    assert.equal(accounts[0]?.context.teamId, teams[here].id)
    const named = accounts[0]?.memberships?.flatMap((org) => org.projects.flatMap((project) =>
      project.teams.map((team) => team.teamId))) ?? []
    assert.deepEqual(named, [teams[here].id], `${here} lists nothing of ${other(here)}`)
  }
  assert.equal((await readSignedInAccounts(prisma, cookies, { here: null })).accounts.length, 2,
    'a request naming no address is not an app’s')
})

/** A UOA session (its credential is never read: the refusal comes first), and the team it asks to enter. */
const uoaSession = async (app: App, targetInterface: App) => {
  const suffix = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { displayName: 'Ada', email: `switch-${suffix}@example.test`,
    uoaSub: `sub-${suffix}` } })
  const organization = await prisma.organization.create({ data: { name: null, externalOrgId: `uoa-org-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const target = { organizationId: `uoa-org-${suffix}`, teamId: `uoa-team-${suffix}` }
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id,
    externalOrgId: target.organizationId, externalTeamId: target.teamId } })
  if (targetInterface === 'family') {
    await writeTeamInterface(prisma, { teamId: team.id, interface: 'family', updatedByUserId: user.id })
  }
  const issued = await issueSessionToken({ sub: user.id, org: organization.id, proj: project.id, team: team.id,
    roles: ['owner'], providerType: 'uoa', providerId: 'uoa', app,
    uoaIdentity: { organizationId: 'source-org', teamId: 'source-team', subject: user.uoaSub!, tokenVersion: 1 },
  }, SECRET, 60)
  return { target, token: issued.token, user }
}

dbTest('a switch to a team of the other app is refused as one the sign-in service does not offer', async (t) => {
  for (const app of ['work', 'family'] as const) {
    for (const targetInterface of ['work', 'family'] as const) {
      const { target, token, user } = await uoaSession(app, targetInterface)
      const server = Fastify()
      t.after(() => server.close())
      await server.register(cookie)
      registerAuthUoaTeamRoute(server, { ...routeDeps(),
        requireActorContext: () => ({ actor: { actorType: 'user', actorId: user.id } }) } as never)
      const response = await server.inject({ method: 'POST', url: '/api/auth/uoa/team', payload: target,
        headers: { authorization: `Bearer ${token}` } })
      if (targetInterface === app) {
        // Past the refusal: with no refresh cookie it stops at the next step.
        assert.equal(response.json().error.code, 'NO_REFRESH_TOKEN', `${app} → ${targetInterface}`)
      } else {
        assert.equal(response.statusCode, 403, response.body)
        assert.equal(response.json().error.code, 'TEAM_NOT_AVAILABLE', `${app} → ${targetInterface}`)
      }
    }
  }
})

dbTest('an invitation to a team of the other app is not accepted from this session', async (t) => {
  for (const app of ['work', 'family'] as const) {
    for (const targetInterface of ['work', 'family'] as const) {
      const { target, token, user } = await uoaSession(app, targetInterface)
      let asked = 0
      const server = Fastify()
      t.after(() => server.close())
      server.addHook('preHandler', async (request) => { request.sessionApp = app })
      registerTeamInvitationAcceptanceRoute(server, { ...routeDeps(),
        requireActorContext: () => ({ actor: { actorType: 'user', actorId: user.id },
          actionContext: { requestId: randomUUID() } }) } as never,
      { fetchImpl: (async () => { asked += 1; return new Response('{}', { status: 503 }) }) as never,
        resolveHost: (async () => ['93.184.216.34']) as never })
      const response = await server.inject({ method: 'POST', url: '/api/team/invitations/invite-1/accept',
        payload: target, headers: { authorization: `Bearer ${token}` } })
      if (targetInterface === app) {
        assert.ok(asked > 0, `${app} → ${targetInterface}: the sign-in service is asked`)
      } else {
        assert.equal(response.statusCode, 400, response.body)
        assert.equal(response.json().error.code, 'INVITATION_NOT_ACCEPTABLE')
        assert.equal(asked, 0, 'refused before the sign-in service is asked anything')
      }
    }
  }
})

dbTest('a family’s invitation returns to the family sign-in, a work team’s to the work one', async () => {
  const { organization, teams, user } = await world()
  for (const app of ['work', 'family'] as const) {
    const sent: Record<string, unknown>[] = []
    const fetchImpl = async (_url: URL, init?: { method?: string; body?: unknown }) => {
      sent.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
      return new Response(JSON.stringify({ ok: true }), { status: 201, headers: { 'content-type': 'application/json' } })
    }
    await sendTeamInvitation(prisma, { organizationId: organization.id, teamId: teams[app].id,
      externalOrgId: 'uoa-org', externalTeamId: `uoa-${app}` }, { email: `invitee-${app}@example.test` } as never,
    { actor: { actorType: 'user', actorId: user.id } } as never,
    { fetchImpl: fetchImpl as never, resolveHost: (async () => ['93.184.216.34']) as never })
    assert.equal(sent[0]?.redirectUrl, app === 'family' ? `${FAMILY}/app/login` : `${WORK}/login`, app)
  }
})

test.after(async () => { if (DATABASE) await prisma.$disconnect() })
