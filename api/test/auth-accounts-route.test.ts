import { uoaDirectoryCacheFixture } from './fixtures/uoa-directory-cache.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import cookie from '@fastify/cookie'
import type { NessieConfig } from '@nessie/config'
import Fastify, { type FastifyInstance } from 'fastify'

import { REFRESH_COOKIE_NAME } from '../src/lib/refresh-cookie.js'
import { registerAuthAccountsRoute, SIGNED_IN_ACCOUNTS_PATH } from '../src/routes/auth-accounts.js'
import { hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import { readCanonicalSelfFixture } from './fixtures/uoa-self-profile.js'
import type { SelfProfileReader } from '../src/services/current-self-profile.js'
import { UoaRosterRejectedError } from '@nessie/team-admin'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { clearUoaTeamDirectoryCache } from '../src/services/uoa-directory-cache.js'

// `GET /api/auth/accounts`: the accounts one browser is signed into, read from
// the refresh cookies it presented without consuming any of them.

const { remember: rememberUoaTeamDirectory } = uoaDirectoryCacheFixture(
  () => ({ subject: 'uoa-subject-work', organizationId: 'uoa-org-work', teamId: 'uoa-team-work', tokenVersion: 3 }),
)

const APP = 'https://app.nessie.works'
const SLOT_B = '0123456789abcdef'
const SLOT_C = 'fedcba9876543210'

const ORG_A = '66666666-6666-4666-8666-666666666661'
const ORG_B = '66666666-6666-4666-8666-666666666662'
const PROJECT_A = '77777777-7777-4777-8777-777777777771'
const PROJECT_B = '77777777-7777-4777-8777-777777777772'
const TEAM_A = '88888888-8888-4888-8888-888888888881'
const TEAM_B = '88888888-8888-4888-8888-888888888883'

type Person = { id: string; email: string; displayName: string; org: string; project: string; team: string }
const ADA: Person = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'ada@personal.example',
  displayName: 'Ada Personal',
  org: ORG_A,
  project: PROJECT_A,
  team: TEAM_A,
}
const ADA_WORK: Person = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'ada@work.example',
  displayName: 'Ada Work',
  org: ORG_B,
  project: PROJECT_B,
  team: TEAM_B,
}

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

let rowCounter = 0
const tokenRow = (rawToken: string, person: Person, overrides: Partial<TokenRow> = {}): TokenRow => {
  rowCounter += 1
  const suffix = rowCounter.toString(16).padStart(12, '0')
  return {
    id: `55555555-5555-4555-8555-${suffix}`,
    userId: person.id,
    familyId: `44444444-4444-4444-8444-${suffix}`,
    sessionId: `33333333-3333-4333-8333-${suffix}`,
    providerId: 'local',
    providerType: 'local-bootstrap',
    tokenHash: hashRefreshToken(rawToken),
    revokedAt: null,
    replacedById: null,
    replayProtectedUntil: null,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  }
}

const createFakePrisma = (tokens: TokenRow[], options: { uoaFamily?: string } = {}) => {
  const people = [ADA, ADA_WORK]
  const person = (id: string) => people.find((candidate) => candidate.id === id)
  type Where = { where: { userId: string } }
  return {
    refreshToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        tokens.find((row) => row.tokenHash === where.tokenHash) ?? null,
      findFirst: async ({ where }: { where: { familyId: string } }) =>
        tokens.find((row) => row.familyId === where.familyId
          && row.revokedAt === null
          && row.expiresAt > new Date()) ?? null,
    },
    authSession: { findUnique: async () => null },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const found = person(where.id)
        return found
          ? {
              id: found.id,
              email: found.email,
              displayName: found.displayName,
              avatarUrl: null,
              avatarAttachmentId: null,
              pronouns: null,
              uoaSub: tokens.some((token) => token.familyId === options.uoaFamily && token.userId === found.id)
                ? 'uoa-subject-work' : null,
              tokenVersion: 0,
              organizationMembers: [{ organizationId: found.org, role: 'owner' }],
              projectMembers: [{ projectId: found.project }],
              teamMembers: [{ teamId: found.team }],
            }
          : null
      },
    },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findMany: async ({ where }: Where) => {
        const found = person(where.userId)
        return found
          ? [{ organizationId: found.org, role: 'owner', organization: { id: found.org, name: `${found.displayName} Org` } }]
          : []
      },
    },
    projectMember: {
      findMany: async ({ where }: Where) => {
        const found = person(where.userId)
        return found
          ? [{ projectId: found.project, project: { id: found.project, name: 'Project', organizationId: found.org } }]
          : []
      },
    },
    teamMember: {
      findMany: async ({ where }: Where) => {
        const found = person(where.userId)
        return found
          ? [{ teamId: found.team, team: { id: found.team, name: `${found.displayName} Team`, project: { id: found.project, teamId: null }, projects: [] } }]
          : []
      },
    },
    uoaSessionCredential: {
      findUnique: async ({ where }: { where: { familyId: string } }) => {
        const row = tokens.find((candidate) => candidate.familyId === where.familyId)
        return options.uoaFamily === where.familyId && row
          ? {
              familyId: row.familyId,
              userId: row.userId,
              providerId: 'uoa',
              subject: 'uoa-subject-work',
              organizationId: 'uoa-org-work',
              teamId: 'uoa-team-work',
              tokenVersion: 3,
              configUrl: 'https://authentication.unlikeotherai.com/config',
              refreshTokenHash: 'h',
              refreshTokenCiphertext: 'c',
              refreshTokenIv: 'i',
              refreshTokenAuthTag: 't',
              refreshTokenExpiresAt: new Date(Date.now() + 60_000),
              lastLocalTokenId: row.id,
              generation: 1,
            }
          : null
      },
    },
    team: {
      findFirst: async () => ({
        id: TEAM_B,
        projectId: PROJECT_B,
        project: { id: PROJECT_B, organizationId: ORG_B, organization: { members: [{ role: 'owner' }] } },
      }),
      findMany: async () => [],
    },
    productAccountLink: {
      findUnique: async () => ({ id: 'link', status: 'linked', uoaSub: 'uoa-subject-work', uoaTokenVersion: 3 }),
    },
  }
}

const buildApp = async (
  prisma: ReturnType<typeof createFakePrisma>, readSelfProfile: SelfProfileReader = readCanonicalSelfFixture,
): Promise<FastifyInstance> => {
  const app = Fastify({ logger: false })
  registerApiErrorHandler(app)
  await app.register(cookie)
  registerAuthAccountsRoute(app, {
    allowedCorsOrigins: new Set([APP]),
    config: { mode: 'selfHosted' } as NessieConfig,
    prisma: prisma as never,
    teamHostBaseDomain: undefined,
    uoaDirectoryRefreshDeps: { settings: null },
    readSelfProfile,
  })
  await app.ready()
  return app
}

const list = (app: FastifyInstance, cookies: string, origin = APP) =>
  app.inject({ method: 'GET', url: SIGNED_IN_ACCOUNTS_PATH, headers: { cookie: cookies, origin } })

const setCookies = (header: string | string[] | undefined): string[] =>
  header === undefined ? [] : Array.isArray(header) ? header : [header]

test('signed out: an empty list that no cache keeps', async () => {
  const app = await buildApp(createFakePrisma([]))
  const response = await list(app, '')
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { data: { accounts: [] } })
  assert.equal(response.headers['cache-control'], 'no-store')
  await app.close()
})

test('every live sign-in is listed with its slot, who it is and where a switch lands', async () => {
  const app = await buildApp(createFakePrisma([tokenRow('raw-a', ADA), tokenRow('raw-b', ADA_WORK)]))
  const response = await list(app, `${REFRESH_COOKIE_NAME}=raw-a; ${REFRESH_COOKIE_NAME}_${SLOT_B}=raw-b`)
  assert.equal(response.statusCode, 200)
  const { accounts } = response.json().data as {
    accounts: Array<{
      context: { teamId: string }
      memberships?: unknown[]
      slot: string | null
      user: { email: string }
      uoaTeams?: unknown[]
    }>
  }
  assert.deepEqual(accounts.map((account) => [account.slot, account.user.email, account.context.teamId]), [
    [null, ADA.email, TEAM_A],
    [SLOT_B, ADA_WORK.email, TEAM_B],
  ])
  assert.equal(accounts[0]?.memberships?.length, 1)
  assert.equal(accounts[0]?.uoaTeams, undefined)
  // Nothing about the refresh families themselves reaches the browser.
  assert.doesNotMatch(response.body, /raw-a|raw-b|44444444-|55555555-/)
  assert.equal(response.headers['set-cookie'], undefined)
  await app.close()
})

test('an ended named slot is dropped and forgotten; an ended original cookie is only dropped', async () => {
  const app = await buildApp(createFakePrisma([
    tokenRow('raw-a', ADA, { revokedAt: new Date() }),
    tokenRow('raw-b', ADA_WORK, { expiresAt: new Date(Date.now() - 1) }),
  ]))
  const response = await list(
    app,
    `${REFRESH_COOKIE_NAME}=raw-a; ${REFRESH_COOKIE_NAME}_${SLOT_B}=raw-b; ${REFRESH_COOKIE_NAME}_${SLOT_C}=unknown`,
  )
  assert.deepEqual(response.json(), { data: { accounts: [] } })
  const cleared = setCookies(response.headers['set-cookie'])
  assert.equal(cleared.length, 2)
  assert.ok(cleared.some((value) => value.startsWith(`${REFRESH_COOKIE_NAME}_${SLOT_B}=;`)))
  assert.ok(cleared.some((value) => value.startsWith(`${REFRESH_COOKIE_NAME}_${SLOT_C}=;`)))
  assert.ok(cleared.every((value) => /Path=\/api\/auth/.test(value)))
  await app.close()
})

test('a slot carrying a just-rotated predecessor is not listed, and never cleared', async () => {
  // Another tab refreshed this account a moment ago: the family lives on under
  // a newer value, so clearing the slot here would sign that tab out.
  const predecessor = tokenRow('raw-old', ADA_WORK, { revokedAt: new Date() })
  const successor = tokenRow('raw-new', ADA_WORK, { familyId: predecessor.familyId })
  const app = await buildApp(createFakePrisma([predecessor, successor]))
  const response = await list(app, `${REFRESH_COOKIE_NAME}_${SLOT_B}=raw-old`)
  assert.deepEqual(response.json(), { data: { accounts: [] } })
  assert.equal(response.headers['set-cookie'], undefined)
  await app.close()
})

test('a UOA sign-in lists its UOA directory rather than local memberships', async () => {
  clearUoaTeamDirectoryCache()
  rememberUoaTeamDirectory(ADA_WORK.id, {
    entries: [{ organizationId: 'uoa-org-work', teamId: 'uoa-team-work', label: 'Work', orgName: 'Work Co' }],
    pendingInvites: [],
  })
  const row = tokenRow('raw-b', ADA_WORK, { providerId: 'uoa', providerType: 'uoa' })
  let profileFailure: Error | undefined
  const app = await buildApp(createFakePrisma([row, tokenRow('raw-a', ADA)], { uoaFamily: row.familyId }),
    async (original) => {
      assert.deepEqual(original, { subject: 'uoa-subject-work', organizationId: 'uoa-org-work',
        teamId: 'uoa-team-work', tokenVersion: 3 })
      if (profileFailure) throw profileFailure
      return { ...await readCanonicalSelfFixture(original), name: null }
    })
  try {
    const response = await list(app, `${REFRESH_COOKIE_NAME}_${SLOT_B}=raw-b`)
    const [account] = response.json().data.accounts as Array<{
      auth: { providerType: string }
      user: { email: string; displayName: string | null; avatarUrl?: string }
      memberships?: unknown[]
      uoaTeams?: Array<{ active: boolean; label: string; teamId: string }>
    }>
    assert.equal(account?.auth.providerType, 'uoa')
    assert.equal(account?.memberships, undefined)
    assert.equal(account?.user.email, 'current@example.test')
    assert.equal(account?.user.displayName, null)
    assert.equal(account?.user.avatarUrl, undefined)
    assert.deepEqual(account?.uoaTeams?.map((team) => [team.teamId, team.label, team.active]), [
      ['uoa-team-work', 'Work', true],
    ])
    profileFailure = new Error('sensitive upstream outage')
    const unavailable = await list(app, `${REFRESH_COOKIE_NAME}_${SLOT_B}=raw-b`)
    assert.equal(unavailable.statusCode, 503)
    assert.equal(unavailable.json().error.code, 'UOA_PROFILE_UNAVAILABLE')
    assert.equal(unavailable.headers['set-cookie'], undefined)
    assert.equal(unavailable.body.includes(ADA_WORK.email), false)
    assert.equal(unavailable.body.includes('sensitive upstream'), false)
    profileFailure = new UoaRosterRejectedError('revoked', 403)
    const revoked = await list(app, `${REFRESH_COOKIE_NAME}=raw-a; ${REFRESH_COOKIE_NAME}_${SLOT_B}=raw-b`)
    assert.equal(revoked.statusCode, 200)
    assert.deepEqual(revoked.json().data.accounts.map(
      (item: { user: { email: string } }) => item.user.email), [ADA.email])
    assert.equal(revoked.headers['set-cookie'], undefined)
    profileFailure = undefined
    const recovered = await list(app, `${REFRESH_COOKIE_NAME}_${SLOT_B}=raw-b`)
    assert.equal(recovered.statusCode, 200)
    assert.equal(recovered.json().data.accounts[0].user.displayName, null)
  } finally {
    clearUoaTeamDirectoryCache()
    await app.close()
  }
})

test('a browser origin the deployment does not serve is refused', async () => {
  const app = await buildApp(createFakePrisma([tokenRow('raw-a', ADA)]))
  const response = await list(app, `${REFRESH_COOKIE_NAME}=raw-a`, 'https://evil.example')
  assert.equal(response.statusCode, 403)
  assert.equal(response.json().data, undefined)
  await app.close()
})
