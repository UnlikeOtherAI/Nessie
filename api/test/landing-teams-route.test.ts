import assert from 'node:assert/strict'
import test from 'node:test'

import cookie from '@fastify/cookie'
import Fastify from 'fastify'

import { registerAuthLandingTeamsRoute } from '../src/routes/auth-landing-teams.js'
import {
  clearUoaTeamDirectoryCache,
  rememberUoaTeamDirectory,
} from '../src/services/uoa-directory-cache.js'
import {
  APP,
  LANDING,
  LANDING_WWW,
  SESSION_A,
  USER_A,
  USER_B,
  buildApp,
  createFakePrisma,
  getLandingTeams,
  liveUoaActor,
  tokenRow,
  REFRESH_COOKIE_NAME,
} from './landing-teams-route-fixture.js'
test('signed out: 200 with no teams, readable only by the landing origin', async () => {
  const app = await buildApp(createFakePrisma({ tokens: [] }))
  const response = await getLandingTeams(app, { origin: LANDING })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { data: { teams: [] } })
  assert.equal(response.headers['access-control-allow-origin'], LANDING)
  assert.equal(response.headers['access-control-allow-credentials'], 'true')
  assert.equal(response.headers['cache-control'], 'no-store')
  await app.close()
})

test('an unknown, revoked or expired cookie reads as signed out', async () => {
  const cases = [
    createFakePrisma({ tokens: [] }),
    createFakePrisma({ tokens: [tokenRow('raw-a', { revokedAt: new Date() })] }),
    createFakePrisma({ tokens: [tokenRow('raw-a', { expiresAt: new Date(Date.now() - 1) })] }),
    createFakePrisma({ tokens: [tokenRow('raw-a')], revokedSessions: [SESSION_A] }),
  ]
  for (const prisma of cases) {
    const app = await buildApp(prisma)
    const response = await getLandingTeams(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { data: { teams: [] } })
    await app.close()
  }
})

test('any other origin is refused and gets no CORS grant — the app and tenant hosts included', async () => {
  const app = await buildApp(
    createFakePrisma({ tokens: [tokenRow('raw-a')] }),
    { teamHostBaseDomain: 'nessie.works' },
  )
  const refused = [
    {},
    { origin: 'https://evil.example' },
    { origin: 'https://nessie.works.attacker.test' },
    { origin: 'http://nessie.works' },
    { origin: 'http://www.nessie.works' },
    { origin: 'https://evil-nessie.works' },
    { origin: 'https://nessie.works.evil.com' },
    { origin: 'https://www.nessie.works.evil.com' },
    { origin: 'https://nessie.works:8443' },
    { origin: 'https://nessie.works/' },
    { origin: 'https://NESSIE.works' },
    { origin: `${LANDING},${LANDING_WWW}` },
    { origin: 'null' },
    { origin: APP },
    { origin: 'https://design.acme.nessie.works' },
  ]
  for (const headers of refused) {
    const response = await getLandingTeams(app, { ...headers, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 403, JSON.stringify(headers))
    assert.equal(response.json().data, undefined)
    assert.notEqual(response.headers['access-control-allow-origin'], LANDING)
    assert.notEqual(response.headers['access-control-allow-origin'], LANDING_WWW)
    if (headers.origin !== APP && headers.origin !== 'https://design.acme.nessie.works') {
      assert.equal(response.headers['access-control-allow-origin'], undefined, JSON.stringify(headers))
    }
  }
  await app.close()
})

test('no landing origin configured: the route answers nobody', async () => {
  const app = await buildApp(createFakePrisma({ tokens: [tokenRow('raw-a')] }), { landingOrigins: [] })
  for (const origin of [LANDING, LANDING_WWW]) {
    const response = await getLandingTeams(app, { origin, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 403, origin)
  }
  await app.close()
})

test('every listed landing origin is admitted, and each grant names only the origin that asked', async () => {
  const app = await buildApp(createFakePrisma({ tokens: [tokenRow('raw-a')] }))
  for (const origin of [LANDING, LANDING_WWW]) {
    const response = await getLandingTeams(app, { origin, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 200, origin)
    assert.equal(response.headers['access-control-allow-origin'], origin)
    assert.equal(response.headers['access-control-allow-credentials'], 'true')
    assert.equal(response.headers['vary'], 'Origin, Cookie')
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.equal(response.json().data.teams.length, 2)
  }
  await app.close()
})

test('a single-entry list still refuses the other landing host', async () => {
  const app = await buildApp(createFakePrisma({ tokens: [] }), { landingOrigins: [LANDING] })
  const refused = await getLandingTeams(app, { origin: LANDING_WWW })
  assert.equal(refused.statusCode, 403)
  assert.equal(refused.headers['access-control-allow-origin'], undefined)
  assert.equal(refused.headers['vary'], 'Origin, Cookie')
  assert.equal(refused.headers['cache-control'], 'no-store')
  await app.close()
})

test('the global CORS policy still does not admit the landing anywhere else', async () => {
  const app = await buildApp(createFakePrisma({ tokens: [] }))
  app.get('/api/other', async () => ({ ok: true }))
  for (const origin of [LANDING, LANDING_WWW]) {
    const response = await app.inject({ method: 'GET', url: '/api/other', headers: { origin } })
    assert.equal(response.headers['access-control-allow-origin'], undefined, origin)
  }
  await app.close()
})

test('signed in without an IdP: only that person\'s teams, first membership active, nothing extra on the wire', async () => {
  const app = await buildApp(createFakePrisma({ tokens: [tokenRow('raw-a')] }))
  const response = await getLandingTeams(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    data: {
      teams: [
        { label: 'Design', orgName: 'Acme', active: true, href: `${APP}/channels` },
        { label: 'Sales', orgName: 'Acme', active: false, href: `${APP}/channels` },
      ],
    },
  })
  assert.doesNotMatch(response.body, /Secret|Other Co|88888888-|66666666-|@/)
  await app.close()
})

test('two accounts signed in on one browser: both accounts\' teams, each current team first', async () => {
  const SLOT = '0123456789abcdef'
  const app = await buildApp(createFakePrisma({
    tokens: [
      tokenRow('raw-a'),
      tokenRow('raw-b', {
        id: '55555555-5555-4555-8555-555555555556',
        userId: USER_B,
        familyId: '44444444-4444-4444-8444-444444444445',
        sessionId: '33333333-3333-4333-8333-333333333334',
      }),
    ],
  }))
  const response = await getLandingTeams(app, {
    origin: LANDING,
    cookie: `${REFRESH_COOKIE_NAME}=raw-a; ${REFRESH_COOKIE_NAME}_${SLOT}=raw-b`,
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json().data.teams.map((team: { label: string; active: boolean }) =>
    [team.label, team.active]), [['Design', true], ['Secret', true], ['Sales', false]])
  await app.close()
})

test('signed in through UOA: the directory, active team first, each linking to its own address', async () => {
  clearUoaTeamDirectoryCache()
  rememberUoaTeamDirectory(USER_A, {
    entries: [
      { organizationId: 'uoa-org-acme', teamId: 'uoa-team-ops', label: 'Operations', orgName: 'Acme' },
      {
        organizationId: 'uoa-org-acme',
        teamId: 'uoa-team-design',
        label: 'Design',
        orgName: 'Acme',
        avatarImageUrl: 'https://authentication.unlikeotherai.com/teams/uoa-team-design/avatar',
      },
    ],
    pendingInvites: [],
  })
  const app = await buildApp(
    createFakePrisma({ tokens: [tokenRow('raw-a', { providerId: 'uoa', providerType: 'uoa' })], uoa: true }),
    {
      readTeamPeople: liveUoaActor,
      teamHostBaseDomain: 'nessie.works',
    },
  )
  try {
    const response = await getLandingTeams(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), {
      data: {
        teams: [
          {
            label: 'Design',
            orgName: 'Acme',
            avatarImageUrl: 'https://authentication.unlikeotherai.com/teams/uoa-team-design/avatar?size=128',
            active: true,
            href: 'https://design.acme.nessie.works/channels',
          },
          {
            label: 'Operations',
            orgName: 'Acme',
            avatarImageUrl: 'https://authentication.unlikeotherai.com/teams/uoa-team-ops/avatar?size=128',
            active: false,
            // No address known: the app's canonical origin.
            href: `${APP}/channels`,
          },
        ],
      },
    })
    assert.doesNotMatch(response.body, /uoa-subject-a|uoa-org-acme/)
  } finally {
    clearUoaTeamDirectoryCache()
    await app.close()
  }
})

/**
 * An organisation with a single team is entered by its own name, so the only
 * team listed in an organisation links to the organisation's address
 * (docs/standards/team-hosts.md, "An organisation's address").
 */
test('the only team listed in an organisation links to the organisation address', async () => {
  clearUoaTeamDirectoryCache()
  rememberUoaTeamDirectory(USER_A, {
    entries: [
      { organizationId: 'uoa-org-acme', teamId: 'uoa-team-design', label: 'Design', orgName: 'Acme' },
      { organizationId: 'uoa-org-other', teamId: 'uoa-team-elsewhere', label: 'Elsewhere', orgName: 'Other' },
    ],
    pendingInvites: [],
  })
  const app = await buildApp(
    createFakePrisma({ tokens: [tokenRow('raw-a', { providerId: 'uoa', providerType: 'uoa' })], uoa: true }),
    {
      readTeamPeople: liveUoaActor,
      teamHostBaseDomain: 'nessie.works',
    },
  )
  try {
    const response = await getLandingTeams(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 200)
    const hrefs = Object.fromEntries(
      (response.json().data.teams as Array<{ label: string; href: string }>)
        .map((team) => [team.label, team.href]),
    )
    assert.deepEqual(hrefs, {
      Design: 'https://acme.nessie.works/channels',
      // No address known: the app's canonical origin, sole or not.
      Elsewhere: `${APP}/channels`,
    })
  } finally {
    clearUoaTeamDirectoryCache()
    await app.close()
  }
})

test('a UOA cookie whose selected team no longer admits its subject contributes no teams', async () => {
  const app = await buildApp(
    createFakePrisma({ tokens: [tokenRow('raw-a', { providerId: 'uoa', providerType: 'uoa' })], uoa: true }),
    { readTeamPeople: async () => [] },
  )
  try {
    const response = await getLandingTeams(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { data: { teams: [] } })
  } finally {
    await app.close()
  }
})

/**
 * A link this deployment cannot serve is worse than the app-wide one.
 *
 * UOA sends a team's two address labels in the directory "so a product can
 * build the address without a second lookup", and Nessie briefly did exactly
 * that. It sends them for every organisation the person belongs to; this
 * deployment can only SERVE the ones on its own UOA client domain. The
 * resolver behind a tenant hostname, the gate that has its certificate issued,
 * and this address lookup are all `/domain/*` reads scoped to `UOA_DOMAIN`, so
 * for an organisation founded on another product's domain the labels are real
 * and the hostname is not: `<team>.<org>.nessie.works` does not complete a TLS
 * handshake, measured against production.
 *
 * So the lookup refusing IS the signal that this deployment has no address for
 * that team, and the row falls back to the app. The remaining gap is unchanged
 * and stated in docs/standards/team-hosts.md: the app opens on the session's
 * current team, and the person switches from there.
 */
test('a team the /domain lookup cannot resolve falls back to the app, not a dead host', async () => {
  clearUoaTeamDirectoryCache()
  rememberUoaTeamDirectory(USER_A, {
    entries: [
      {
        active: true,
        label: 'General',
        orgName: 'KiloMayo',
        orgSlug: 'kilomayo',
        organizationId: 'uoa-org-kilomayo',
        teamId: 'uoa-team-general',
        teamSlug: 'general',
      },
    ],
    pendingInvites: [],
  } as never)
  let lookups = 0
  const app = Fastify()
  await app.register(cookie)
  registerAuthLandingTeamsRoute(app, {
    adminOrigin: APP,
    landingOrigins: new Set([LANDING]),
    prisma: createFakePrisma({
      tokens: [tokenRow('raw-a', { providerId: 'uoa', providerType: 'uoa' })],
      uoa: true,
    }) as never,
    // Every lookup refused, the way `/domain/*` refuses a cross-domain org.
    resolveTeamAddress: async () => { lookups += 1; return null },
    readTeamPeople: liveUoaActor,
    teamHostBaseDomain: 'nessie.works',
    uoaDirectoryRefreshDeps: { settings: null },
  })
  try {
    const response = await getLandingTeams(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 200)
    assert.equal(
      response.json().data.teams[0]?.href,
      'https://app.nessie.works/channels',
      'labels this deployment cannot serve must not become the link',
    )
    assert.equal(lookups, 1, 'the lookup is the test of whether an address exists')
  } finally {
    clearUoaTeamDirectoryCache()
    await app.close()
  }
})
