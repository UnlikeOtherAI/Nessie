import assert from 'node:assert/strict'
import test, { before, after } from 'node:test'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'

import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import Fastify, { type FastifyInstance } from 'fastify'

import { REFRESH_COOKIE_NAME } from '../src/lib/refresh-cookie.js'
import { createCorsOriginChecker } from '../src/lib/server-origin-policy.js'
import { LANDING_TEAMS_PATH, registerAuthLandingTeamsRoute } from '../src/routes/auth-landing-teams.js'
import { directoryDepsFor, settings } from './support/tenant-host-live-fixture.js'
import type { UoaTeamDirectory } from '../src/services/uoa-team-directory.js'
let upstreamDirectory: UoaTeamDirectory | undefined
const setDirectoryFixture = (directory: UoaTeamDirectory) => { upstreamDirectory = directory }
import { hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import { withTeamInterfaces } from './support/team-interface-fakes.js'

let original: Awaited<ReturnType<typeof createUoaAssuranceFixture>>
before(async () => {
  original = await createUoaAssuranceFixture({ subject: 'uoa-subject-a',
    organizationId: 'uoa-org-acme', teamId: 'uoa-team-design', tokenVersion: 3 }, settings)
})
after(async () => { await original?.close() })

const LANDING = 'https://nessie.works'
const LANDING_WWW = 'https://www.nessie.works'
const APP = 'https://app.nessie.works'

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const SESSION_A = '33333333-3333-4333-8333-333333333333'
const FAMILY_A = '44444444-4444-4444-8444-444444444444'
const TOKEN_ROW_A = '55555555-5555-4555-8555-555555555555'

type TokenRow = {
  id: string
  userId: string
  familyId: string
  sessionId: string
  providerId: string
  providerType: string
  tokenHash: string
  revokedAt: Date | null
  replacedById: string | null
  replayProtectedUntil: Date | null
  expiresAt: Date
}

const tokenRow = (rawToken: string, overrides: Partial<TokenRow> = {}): TokenRow => ({
  id: TOKEN_ROW_A,
  userId: USER_A,
  familyId: FAMILY_A,
  sessionId: SESSION_A,
  providerId: 'local',
  providerType: 'local-bootstrap',
  tokenHash: hashRefreshToken(rawToken),
  revokedAt: null,
  replacedById: null,
  replayProtectedUntil: null,
  expiresAt: new Date(Date.now() + 60_000),
  ...overrides,
})

/**
 * Two people's memberships in one store, so "only that person's teams" is a
 * property the query has to earn rather than the fixture handing it over.
 */
const createFakePrisma = (input: {
  tokens: TokenRow[]
  revokedSessions?: string[]
  uoa?: boolean
  legacy?: boolean
}) => {
  const orgMembers = [
    { userId: USER_A, organizationId: '66666666-6666-4666-8666-666666666661', role: 'owner', organization: { id: '66666666-6666-4666-8666-666666666661', name: 'Acme' } },
    { userId: USER_B, organizationId: '66666666-6666-4666-8666-666666666662', role: 'owner', organization: { id: '66666666-6666-4666-8666-666666666662', name: 'Other Co' } },
  ]
  const projectMembers = [
    { userId: USER_A, projectId: '77777777-7777-4777-8777-777777777771', project: { id: '77777777-7777-4777-8777-777777777771', name: 'Acme', organizationId: '66666666-6666-4666-8666-666666666661' } },
    { userId: USER_B, projectId: '77777777-7777-4777-8777-777777777772', project: { id: '77777777-7777-4777-8777-777777777772', name: 'Other', organizationId: '66666666-6666-4666-8666-666666666662' } },
  ]
  const teamMembers = [
    { userId: USER_A, teamId: '88888888-8888-4888-8888-888888888881', createdAt: new Date(1), team: { id: '88888888-8888-4888-8888-888888888881', name: 'Design', project: { id: '77777777-7777-4777-8777-777777777771', teamId: null }, projects: [] } },
    { userId: USER_A, teamId: '88888888-8888-4888-8888-888888888882', createdAt: new Date(2), team: { id: '88888888-8888-4888-8888-888888888882', name: 'Sales', project: { id: '77777777-7777-4777-8777-777777777771', teamId: null }, projects: [] } },
    { userId: USER_B, teamId: '88888888-8888-4888-8888-888888888883', createdAt: new Date(0), team: { id: '88888888-8888-4888-8888-888888888883', name: 'Secret', project: { id: '77777777-7777-4777-8777-777777777772', teamId: null }, projects: [] } },
  ]
  type Where = { where: { userId: string } }
  const byCreation = <Row extends { createdAt?: Date }>(rows: Row[]): Row[] =>
    [...rows].sort((left, right) => (left.createdAt?.getTime() ?? 0) - (right.createdAt?.getTime() ?? 0))
  return {
    // `loadLocalSessionScope`: the membership a local session lands on, oldest first.
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => ({
        tokenVersion: 0,
        organizationMembers: orgMembers.filter((row) => row.userId === where.id),
        projectMembers: projectMembers.filter((row) => row.userId === where.id),
        teamMembers: byCreation(teamMembers.filter((row) => row.userId === where.id)),
      }),
    },
    refreshToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        input.tokens.find((row) => row.tokenHash === where.tokenHash) ?? null,
    },
    authSession: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        input.revokedSessions?.includes(where.id) ? { revokedAt: new Date() } : null,
    },
    organizationMember: {
      findMany: async ({ where }: Where) => orgMembers.filter((row) => row.userId === where.userId),
    },
    projectMember: {
      findMany: async ({ where }: Where) => projectMembers.filter((row) => row.userId === where.userId),
    },
    teamMember: {
      findMany: async ({ where }: Where) => teamMembers.filter((row) => row.userId === where.userId),
      findFirst: async ({ where }: Where) =>
        [...teamMembers]
          .filter((row) => row.userId === where.userId)
          .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())[0] ?? null,
    },
    uoaSessionCredential: {
      findUnique: async ({ where }: { where: { familyId: string } }) => input.uoa && where.familyId === FAMILY_A
        ? {
            familyId: FAMILY_A,
            userId: USER_A,
            providerId: 'uoa',
            subject: 'uoa-subject-a',
            organizationId: 'uoa-org-acme',
            teamId: 'uoa-team-design',
            tokenVersion: 3, assuranceCredentialId: input.legacy ? null : original.identity.assuranceCredentialId,
            configUrl: 'https://authentication.unlikeotherai.com/config',
            refreshTokenHash: 'h',
            refreshTokenCiphertext: 'c',
            refreshTokenIv: 'i',
            refreshTokenAuthTag: 't',
            refreshTokenExpiresAt: new Date(Date.now() + 60_000),
            lastLocalTokenId: TOKEN_ROW_A,
            generation: 1,
          }
        : null,
    },
    uoaAssuranceCredential: { findUnique: async () => ({ id: original.identity.assuranceCredentialId,
      familyId: FAMILY_A, revokedAt: null, clientDomain: settings.sourceDomain,
      subject: 'uoa-subject-a', organizationId: 'uoa-org-acme', teamId: 'uoa-team-design', tokenVersion: 3,
      expiresAt: new Date(Date.now() + 600_000) }) },
    team: {
      // `resolveUoaLocalSessionContext` → the local team the UOA session proves.
      findFirst: async () => ({
        id: '88888888-8888-4888-8888-888888888881',
        projectId: '77777777-7777-4777-8777-777777777771',
        project: { id: '77777777-7777-4777-8777-777777777771', organizationId: '66666666-6666-4666-8666-666666666661', organization: { members: [{ role: 'owner' }] } },
      }),
      // `addLocalTeamAvatarIds`: no local avatar relay ids in this fixture.
      findMany: async () => [],
    },
    // The team interface read; nothing stored means every team is work.
    scopedSetting: { findMany: async () => [] },
    productAccountLink: {
      findUnique: async () => ({ id: 'link-a', status: 'linked', uoaSub: 'uoa-subject-a', uoaTokenVersion: 3 }),
    },
  }
}

const buildApp = async (
  prisma: ReturnType<typeof createFakePrisma>,
  options: { landingOrigins?: string[]; teamHostBaseDomain?: string } = {},
): Promise<FastifyInstance> => {
  const app = Fastify()
  // The API-wide policy exactly as production registers it: the landing is
  // not in the allowlist, the app is.
  await app.register(cors, {
    credentials: true,
    origin: createCorsOriginChecker({
      allowedOrigins: new Set([APP]),
      mode: 'selfHosted',
      teamHostBaseDomain: options.teamHostBaseDomain,
    }),
  })
  await app.register(cookie)
  registerAuthLandingTeamsRoute(app, {
    authSecret: 'landing-entry-test-secret',
    prisma: withTeamInterfaces(prisma) as never,
    landingOrigins: new Set(options.landingOrigins ?? [LANDING, LANDING_WWW]),
    teamHostBaseDomain: options.teamHostBaseDomain,
    adminOrigin: APP,
    resolveTeamAddress: async (teamId) =>
      teamId === 'uoa-team-design' ? { teamSlug: 'design', orgSlug: 'acme' } : null,
    uoaAssuranceResolver: original.resolver,
    uoaDirectoryRefreshDeps: directoryDepsFor('uoa-org-acme', upstreamDirectory?.entries ?? []),
  })
  return app
}

const get = (app: FastifyInstance, headers: Record<string, string>) =>
  app.inject({ method: 'GET', url: LANDING_TEAMS_PATH, headers })
const withoutEntryLinks = (body: { data: { teams: Array<Record<string, unknown>> } }) =>
  ({ data: { teams: body.data.teams.map(team => Object.fromEntries(
    Object.entries(team).filter(([key]) => key !== 'entryHref'))) } })

test('signed out: 200 with no teams, readable only by the landing origin', async () => {
  const app = await buildApp(createFakePrisma({ tokens: [] }))
  const response = await get(app, { origin: LANDING })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { data: { teams: [] } })
  assert.equal(response.headers['access-control-allow-origin'], LANDING)
  assert.equal(response.headers['access-control-allow-credentials'], 'true')
  assert.equal(response.headers['cache-control'], 'no-store')
  await app.close()
})

test('a legacy UOA session is not advertised as an available team sign-in', async () => {
  const app = await buildApp(createFakePrisma({ uoa: true, legacy: true,
    tokens: [tokenRow('legacy', { providerId: 'uoa', providerType: 'uoa' })] }))
  try {
    const response = await get(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=legacy` })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json(), { data: { teams: [] } })
    assert.equal(response.headers['set-cookie'], undefined)
  } finally { await app.close() }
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
    const response = await get(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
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
    const response = await get(app, { ...headers, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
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
    const response = await get(app, { origin, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 403, origin)
  }
  await app.close()
})

test('every listed landing origin is admitted, and each grant names only the origin that asked', async () => {
  const app = await buildApp(createFakePrisma({ tokens: [tokenRow('raw-a')] }))
  for (const origin of [LANDING, LANDING_WWW]) {
    const response = await get(app, { origin, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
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
  const refused = await get(app, { origin: LANDING_WWW })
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
  const response = await get(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(withoutEntryLinks(response.json()), {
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
  const response = await get(app, {
    origin: LANDING,
    cookie: `${REFRESH_COOKIE_NAME}=raw-a; ${REFRESH_COOKIE_NAME}_${SLOT}=raw-b`,
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json().data.teams.map((team: { label: string; active: boolean }) =>
    [team.label, team.active]), [['Design', true], ['Secret', true], ['Sales', false]])
  await app.close()
})

test('signed in through UOA: the directory, active team first, each linking to its own address', async () => {
  upstreamDirectory = undefined
  setDirectoryFixture({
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
    { teamHostBaseDomain: 'nessie.works' },
  )
  try {
    const response = await get(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(withoutEntryLinks(response.json()), {
      data: {
        teams: [
          {
            label: 'Design',
            orgName: 'Acme',
            avatarImageUrl: 'https://authentication.unlikeotherai.com/teams/uoa-team-design/avatar?size=128',
            active: true,
            href: 'https://acme.nessie.works/design/channels',
          },
          { label: 'Operations', orgName: 'Acme',
            avatarImageUrl: 'https://uoa.test/teams/uoa-team-ops/avatar?size=128', active: false, href: null },
        ],
      },
    })
    assert.doesNotMatch(response.body, /uoa-subject-a|uoa-org-acme/)
  } finally {
    upstreamDirectory = undefined
    await app.close()
  }
})

/**
 * An organisation with a single team is entered by its own name, so the only
 * team listed in an organisation links to the organisation's address
 * (docs/standards/team-hosts.md, "An organisation's address").
 */
test('the only team keeps its stable path when other teams are added', async () => {
  upstreamDirectory = undefined
  setDirectoryFixture({
    entries: [
      { organizationId: 'uoa-org-acme', teamId: 'uoa-team-design', label: 'Design', orgName: 'Acme' },
      { organizationId: 'uoa-org-other', teamId: 'uoa-team-elsewhere', label: 'Elsewhere', orgName: 'Other' },
    ],
    pendingInvites: [],
  })
  const app = await buildApp(
    createFakePrisma({ tokens: [tokenRow('raw-a', { providerId: 'uoa', providerType: 'uoa' })], uoa: true }),
    { teamHostBaseDomain: 'nessie.works' },
  )
  try {
    const response = await get(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 200)
    const hrefs = Object.fromEntries(
      (response.json().data.teams as Array<{ label: string; href: string }>)
        .map((team) => [team.label, team.href]),
    )
    assert.deepEqual(hrefs, {
      Design: 'https://acme.nessie.works/design/channels',
      Elsewhere: null,
      // No address known: the app's canonical origin, sole or not.

    })
  } finally {
    upstreamDirectory = undefined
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
test('an unresolved domain never produces a link to the wrong team', async () => {
  upstreamDirectory = undefined
  setDirectoryFixture({
    entries: [
      {
        active: true,
        label: 'General',
        orgName: 'KiloMayo',
        orgSlug: 'kilomayo',
        organizationId: 'uoa-org-acme',
        teamId: 'uoa-team-design',
        teamSlug: 'general',
      },
    ],
    pendingInvites: [],
  } as never)
  let lookups = 0
  const app = Fastify()
  await app.register(cookie)
  registerAuthLandingTeamsRoute(app, {
    authSecret: 'landing-entry-test-secret',
    adminOrigin: APP,
    landingOrigins: new Set([LANDING]),
    prisma: withTeamInterfaces(createFakePrisma({
      tokens: [tokenRow('raw-a', { providerId: 'uoa', providerType: 'uoa' })],
      uoa: true,
    })) as never,
    // Every lookup refused, the way `/domain/*` refuses a cross-domain org.
    resolveTeamAddress: async () => { lookups += 1; return null },
    teamHostBaseDomain: 'nessie.works',
    uoaAssuranceResolver: original.resolver,
    uoaDirectoryRefreshDeps: directoryDepsFor('uoa-org-acme', upstreamDirectory?.entries ?? []),
  })
  try {
    const response = await get(app, { origin: LANDING, cookie: `${REFRESH_COOKIE_NAME}=raw-a` })
    assert.equal(response.statusCode, 200)
    assert.equal(
      response.json().data.teams[0]?.href,
      null,
      'labels this deployment cannot serve must not become the link',
    )
    assert.equal(lookups, 1, 'the lookup is the test of whether an address exists')
  } finally {
    upstreamDirectory = undefined
    await app.close()
  }
})
