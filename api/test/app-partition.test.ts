import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'

/**
 * Two apps, one sign-in (docs/standards/team-hosts.md, "Two apps, one
 * sign-in"): a session belongs to the app it signed in at, is not signed in
 * at the other app's address, and reaches only teams of its app's interface,
 * in both directions. Without a family address there is one app.
 */
const FAMILY = 'https://family.nessie.test'
const WORK = 'https://nessie.test'
process.env.NESSIE_FAMILY_ORIGIN = FAMILY

const {
  appOfOrigin, appOfSignInRedirect, appsArePartitioned, sessionSignedInHere, teamInApp,
} = await import('../src/lib/app-interface.js')
const { familyNativeSignInRedirectUrl } = await import('../src/lib/family-origin.js')
const { issueSessionToken, verifySessionToken } = await import('../src/auth/session.js')
const { createRequestAdmission, getAuthorizationToken } = await import('../src/services/request-admission.js')
const { createUoaHumanAdmission } = await import('@nessie/runtime')
const { scopeMeToApp } = await import('../src/services/me-app-scope.js')

const withoutFamilyAddress = async (run: () => unknown | Promise<unknown>): Promise<void> => {
  delete process.env.NESSIE_FAMILY_ORIGIN
  try { await run() } finally { process.env.NESSIE_FAMILY_ORIGIN = FAMILY }
}

test('a sign-in’s app is where it finished, compared exactly; every look-alike is work', () => {
  assert.equal(appOfSignInRedirect(`${FAMILY}/app/login`), 'family')
  assert.equal(appOfSignInRedirect(familyNativeSignInRedirectUrl() ?? ''), 'family')
  for (const nearMiss of [`${FAMILY}/app/login/`, `${FAMILY}/app/login?x=1`, `${FAMILY}/login`,
    'https://evil-family.nessie.test/app/login', 'https://family.nessie.test.evil.test/app/login',
    'http://family.nessie.test/app/login', `${WORK}/login`, 'nessie://auth/callback']) {
    assert.equal(appOfSignInRedirect(nearMiss), 'work', nearMiss)
  }
})

test('a request’s address is its Origin, compared exactly; none names no address', () => {
  assert.equal(appOfOrigin(FAMILY), 'family')
  assert.equal(appOfOrigin(`${FAMILY}/`), 'family')
  for (const nearMiss of ['https://evil-family.nessie.test', 'https://family.nessie.test.evil.test',
    'https://family.nessie.test:8443', 'http://family.nessie.test', WORK, 'null']) {
    assert.equal(appOfOrigin(nearMiss), 'work', nearMiss)
  }
  assert.equal(appOfOrigin(undefined), null)
  assert.equal(sessionSignedInHere('family', { headers: {} }), true, 'a CLI has no address to be refused at')
  assert.equal(sessionSignedInHere('family', { headers: { origin: WORK } }), false)
  assert.equal(sessionSignedInHere('work', { headers: { origin: FAMILY } }), false)
})

test('without a family address there is one app and every team is in it', async () => {
  await withoutFamilyAddress(async () => {
    assert.equal(appsArePartitioned(), false)
    assert.equal(appOfOrigin(FAMILY), null)
    assert.equal(appOfSignInRedirect(`${FAMILY}/app/login`), 'work')
    assert.equal(teamInApp('family', 'work'), true)
    assert.equal(teamInApp('work', 'family'), true)
    const memberships = [{ organizationId: 'o', role: 'owner', projects: [{ projectId: 'p', teams: [
      { teamId: 'w', interface: 'work' as const }, { teamId: 'f', interface: 'family' as const }] }] }]
    const scoped = await scopeMeToApp(null as unknown as PrismaClient, { app: 'work', userId: 'u',
      teamInterface: 'work', memberships: memberships as never, uoaTeams: undefined, uoaPendingInvites: undefined })
    assert.deepEqual(scoped.memberships, memberships)
  })
})

test('a session’s app rides in its signed token: a client cannot change it', async () => {
  const secret = 'synthetic-app-claim-secret'
  const id = '00000000-0000-4000-8000-0000000000aa'
  const issued = await issueSessionToken({ sub: id, org: id, proj: id, team: id, roles: ['owner'],
    providerType: 'local-bootstrap', providerId: 'local', app: 'family' }, secret, 60)
  const verified = await verifySessionToken(issued.token, secret)
  assert.ok(verified.ok)
  assert.equal(verified.claims.app, 'family')
  const [header, payload, signature] = issued.token.split('.')
  const changed = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload ?? '', 'base64url').toString()),
    app: 'work' })).toString('base64url')
  assert.equal((await verifySessionToken(`${header}.${changed}.${signature}`, secret)).ok, false)
})

// Request admission, with the database's answers stood in: the selected team's interface is the one fact varied.
const ID = '00000000-0000-4000-8000-0000000000bb'
const SECRET = 'synthetic-partition-admission-secret'
const admissionApp = async (teamInterface: 'work' | 'family') => {
  const prisma = {
    user: { findUnique: async () => ({ id: ID, tokenVersion: 0, uoaSub: null }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    organizationMember: {
      findUnique: async () => ({ role: 'owner', deactivatedAt: null }),
      findFirst: async () => ({ id: ID }),
    },
    refreshToken: { findFirst: async () => ({ id: 'live' }) },
    scopedSetting: { findMany: async () => teamInterface === 'family' ? [{ teamId: ID, value: 'family' }] : [] },
  } as unknown as PrismaClient
  const admit = createRequestAdmission({ authSecret: SECRET, getAuthorizationToken, prisma,
    isSessionRevokedById: async () => false, humanAuthority: createUoaHumanAdmission(prisma, { uoaConfigured: false }) })
  const app = Fastify()
  const answer = (route: string) => async (request: Parameters<typeof admit>[0], reply: Parameters<typeof admit>[1]) => {
    const state = await admit(request, reply)
    if (!state) return reply
    return { route, sessionApp: request.sessionApp, teamId: state.actorContext.tenant.teamId ?? null,
      outside: state.authority === 'organization' && state.selectedTeamOutsideApp === true }
  }
  app.get('/team', answer('team'))
  app.get('/organization', { config: { sessionAuthority: 'organization' } }, answer('organization'))
  app.get('/entry', { config: { sessionAuthority: 'organization', withoutAppTeam: true } }, answer('entry'))
  return app
}
const token = async (app: 'work' | 'family') => (await issueSessionToken({ sub: ID, org: ID, proj: ID, team: ID,
  roles: ['owner'], providerType: 'local-bootstrap', providerId: 'local', tv: 0, app }, SECRET, 60)).token

test('a session at the other app’s address is not signed in there, in both directions', async (t) => {
  for (const [sessionApp, here, elsewhere] of [['family', FAMILY, WORK], ['work', WORK, FAMILY]] as const) {
    const app = await admissionApp(sessionApp)
    t.after(() => app.close())
    const authorization = `Bearer ${await token(sessionApp)}`
    const home = await app.inject({ url: '/team', headers: { authorization, origin: here } })
    assert.equal(home.statusCode, 200, home.body)
    assert.equal(home.json().sessionApp, sessionApp)
    for (const route of ['/team', '/organization', '/entry']) {
      const away = await app.inject({ url: route, headers: { authorization, origin: elsewhere } })
      assert.equal(away.statusCode, 401, `${sessionApp} ${route}: ${away.body}`)
      assert.equal(away.json().error.code, 'AUTH_REQUIRED')
    }
    // A request with no address (not a browser) is the session's own.
    assert.equal((await app.inject({ url: '/team', headers: { authorization } })).statusCode, 200)
  }
})

test('a selected team of the other app is not the session’s: only its way back in is open', async (t) => {
  for (const [sessionApp, teamInterface, origin] of [['family', 'work', FAMILY], ['work', 'family', WORK]] as const) {
    const app = await admissionApp(teamInterface)
    t.after(() => app.close())
    const headers = { authorization: `Bearer ${await token(sessionApp)}`, origin }
    const team = await app.inject({ url: '/team', headers })
    assert.equal(team.statusCode, 403, team.body)
    assert.equal(team.json().error.code, 'NOT_A_MEMBER', 'answered as a team the person is not in')
    assert.equal((await app.inject({ url: '/organization', headers })).statusCode, 403,
      'the other app’s organisation is not read through such a session')
    const entry = await app.inject({ url: '/entry', headers })
    assert.equal(entry.statusCode, 200, entry.body)
    assert.deepEqual(entry.json(), { route: 'entry', sessionApp, teamId: null, outside: true })
  }
})

test('without a family address the selected team decides nothing new', async (t) => {
  await withoutFamilyAddress(async () => {
    const app = await admissionApp('family')
    t.after(() => app.close())
    const headers = { authorization: `Bearer ${await token('work')}`, origin: FAMILY }
    const team = await app.inject({ url: '/team', headers })
    assert.equal(team.statusCode, 200, team.body)
  })
})

test('a /me answer’s lists hold only the session’s app, in both directions', async () => {
  const memberships = [
    { organizationId: 'shared', role: 'owner', projects: [
      { projectId: 'work-home', teams: [{ teamId: 'w', interface: 'work' as const }] },
      { projectId: 'family-home', teams: [{ teamId: 'f', interface: 'family' as const }] },
      { projectId: 'teamless', teams: [] },
    ] },
    { organizationId: 'only-family', role: 'owner', projects: [
      { projectId: 'parents', teams: [{ teamId: 'f2', interface: 'family' as const }] },
    ] },
  ]
  const uoaTeams = [
    { organizationId: 'ow', teamId: 'tw', label: 'Acme', interface: 'work' as const, active: true },
    { organizationId: 'of', teamId: 'tf', label: 'The Carters', interface: 'family' as const, active: false },
  ]
  const forApp = (app: 'work' | 'family') => scopeMeToApp(null as unknown as PrismaClient, {
    app, userId: 'u', teamInterface: app, memberships: memberships as never, uoaTeams, uoaPendingInvites: undefined,
  })
  const family = await forApp('family')
  assert.deepEqual(family.memberships.map((org) => [org.organizationId, org.projects.map((p) => p.projectId)]),
    [['shared', ['family-home', 'teamless']], ['only-family', ['parents']]])
  assert.deepEqual(family.uoaTeams?.map((team) => team.teamId), ['tf'])
  const work = await forApp('work')
  assert.deepEqual(work.memberships.map((org) => [org.organizationId, org.projects.map((p) => p.projectId)]),
    [['shared', ['work-home', 'teamless']]], 'an organisation of families only is not named to work')
  assert.deepEqual(work.uoaTeams?.map((team) => team.teamId), ['tw'])
  assert.equal(work.appTeam, undefined)
})

// Against Postgres: where a session lands, what it may switch to and what a new person's family reads as.
const DATABASE = process.env.DATABASE_URL
const prisma = DATABASE ? new PrismaClient() : (null as unknown as PrismaClient)

const localWorld = async (teams: readonly ('work' | 'family')[]) => {
  const { writeTeamInterface } = await import('@nessie/team-admin')
  const suffix = randomUUID().slice(0, 8)
  const user = await prisma.user.create({ data: { displayName: 'Sam', email: `partition-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `partition-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  const made: { id: string; projectId: string; interface: 'work' | 'family' }[] = []
  for (const [index, teamInterface] of teams.entries()) {
    const project = await prisma.project.create({ data: { name: `p-${index}-${suffix}`, organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: `${teamInterface}-${index}`, projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
    if (teamInterface === 'family') {
      await writeTeamInterface(prisma, { teamId: team.id, interface: 'family', updatedByUserId: user.id })
    }
    made.push({ id: team.id, projectId: project.id, interface: teamInterface })
  }
  return { organization, teams: made, user }
}

test('a local sign-in lands in a team of its app, and in none of the other', { skip: !DATABASE }, async () => {
  const { createSessionIssuers } = await import('../src/services/session-issuers.js')
  const { buildLocalSession } = createSessionIssuers({ authSecret: SECRET, defaultProviderType: 'local-bootstrap',
    prisma, tokenTtlSeconds: 60 })
  // Work first, so the oldest membership is the work team in both directions' worst case.
  const both = await localWorld(['work', 'family'])
  const [work, family] = both.teams
  const familySession = await buildLocalSession(both.user.id, [], undefined, { appInterface: 'family' })
  assert.equal(familySession.claims.app, 'family')
  assert.equal(familySession.claims.team, family?.id)
  assert.equal(familySession.claims.proj, family?.projectId)
  const workSession = await buildLocalSession(both.user.id, [], undefined, { appInterface: 'work' })
  assert.equal(workSession.claims.team, work?.id)

  // A renewal keeps the app the session was issued in, whatever the renewal says.
  const renewed = await buildLocalSession(both.user.id, [], undefined,
    { sessionId: familySession.sessionId, appInterface: 'work' })
  assert.equal(renewed.claims.app, 'family')
  assert.equal(renewed.claims.team, family?.id)
  const stored = await prisma.authSession.findUniqueOrThrow({ where: { id: familySession.sessionId } })
  assert.equal(stored.appInterface, 'family')

  // Somebody with only a work team, signed in at the family address, has no team there.
  const onlyWork = await localWorld(['work'])
  const none = await buildLocalSession(onlyWork.user.id, [], undefined, { appInterface: 'family' })
  assert.equal(none.claims.app, 'family')
  assert.equal(none.claims.team, onlyWork.teams[0]?.id, 'the session stands in a team it cannot use there')
  const { readTeamInterface } = await import('@nessie/team-admin')
  assert.equal(teamInApp(await readTeamInterface(prisma, none.claims.team), 'family'), false)
})

test('a switch to a team of the other app is refused as a team the person is not in', { skip: !DATABASE }, async () => {
  const { createSessionIssuers } = await import('../src/services/session-issuers.js')
  const { switchActorContext, ActorContextSwitchError } = await import('../src/services/actor-context-switch.js')
  const issuers = createSessionIssuers({ authSecret: SECRET, defaultProviderType: 'local-bootstrap',
    prisma, tokenTtlSeconds: 60 })
  const world = await localWorld(['work', 'family', 'family'])
  const [work, family, second] = world.teams
  const switchTo = async (sessionApp: 'work' | 'family', target: typeof work) => {
    const from = await issuers.buildLocalSession(world.user.id, [], undefined, { appInterface: sessionApp })
    return switchActorContext(prisma, { buildSessionForUser: issuers.buildSessionForUser, currentClaims: from.claims,
      organizationId: world.organization.id, projectId: target!.projectId, teamId: target!.id, userId: world.user.id })
  }
  await assert.rejects(switchTo('family', work), (error: unknown) =>
    error instanceof ActorContextSwitchError && error.code === 'NOT_A_MEMBER')
  await assert.rejects(switchTo('work', family), (error: unknown) =>
    error instanceof ActorContextSwitchError && error.code === 'NOT_A_MEMBER')
  const moved = await switchTo('family', second)
  assert.equal(moved.session.claims.team, second?.id)
  assert.equal(moved.session.claims.app, 'family', 'the new session stays in the app it came from')
})

test('a family its creator has not entered yet is already a family to them, and work to anybody else',
  { skip: !DATABASE }, async () => {
    const { readUoaTeamAppInterfaces } = await import('../src/services/uoa-team-app.js')
    const { ORGANIZATION_CREATED_ACTION } = await import('../src/services/provisioned-team-interface.js')
    const world = await localWorld([])
    const stranger = await localWorld([])
    const team = { organizationId: `uoa-org-${randomUUID()}`, teamId: `uoa-team-${randomUUID()}` }
    await prisma.auditLog.create({ data: { organizationId: world.organization.id, actorType: 'user',
      actorId: world.user.id, action: ORGANIZATION_CREATED_ACTION, resourceType: 'organization',
      resourceId: team.organizationId, outcome: 'success', requestId: randomUUID(),
      metadata: { externalOrgId: team.organizationId, externalTeamId: team.teamId, teamInterface: 'family' } } })
    assert.equal((await readUoaTeamAppInterfaces(prisma, [team], world.user.id))(team), 'family')
    assert.equal((await readUoaTeamAppInterfaces(prisma, [team], stranger.user.id))(team), 'work')
  })

test('a session with no team in its app is given one: the last it used there, else a stable choice',
  { skip: !DATABASE }, async () => {
    const { pickAppTeam } = await import('../src/services/uoa-team-app.js')
    const world = await localWorld([])
    const candidates = [
      { organizationId: 'org-b', teamId: 'team-b', label: 'The Bakers' },
      { organizationId: 'org-a', teamId: 'team-a', label: 'The Carters' },
    ]
    assert.equal((await pickAppTeam(prisma, { userId: world.user.id, app: 'family', candidates }))?.teamId, 'team-b',
      'with nothing used yet, the first by name')
    // The family a previous family-app session was in, as its sign-in service credential records it.
    const sessionId = randomUUID()
    await prisma.authSession.create({ data: { id: sessionId, userId: world.user.id, appInterface: 'family' } })
    const familyId = randomUUID()
    const local = await prisma.refreshToken.create({ data: { userId: world.user.id, familyId, sessionId,
      providerId: 'uoa', providerType: 'uoa', tokenHash: `hash-${randomUUID()}`, expiresAt: new Date(Date.now() + 60_000) } })
    await prisma.uoaSessionCredential.create({ data: { familyId, userId: world.user.id, providerId: 'uoa',
      subject: `sub-${randomUUID()}`, organizationId: 'org-a', teamId: 'team-a', tokenVersion: 1,
      configUrl: 'https://api.example.test/config', refreshTokenHash: `uoa-${randomUUID()}`,
      refreshTokenCiphertext: 'x', refreshTokenIv: 'x', refreshTokenAuthTag: 'x',
      refreshTokenExpiresAt: new Date(Date.now() + 60_000), lastLocalTokenId: local.id } })
    assert.equal((await pickAppTeam(prisma, { userId: world.user.id, app: 'family', candidates }))?.teamId, 'team-a')
    assert.equal((await pickAppTeam(prisma, { userId: world.user.id, app: 'work', candidates }))?.teamId, 'team-b',
      'what a family-app session used says nothing about the work app')
  })

test.after(async () => { if (DATABASE) await prisma.$disconnect() })
