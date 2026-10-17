import assert from 'node:assert/strict'
import test from 'node:test'

import cookie from '@fastify/cookie'
import type { NessieConfig } from '@nessie/config'
import {
  listLiveTeamPeopleWithNames,
  UoaRosterUnavailableError,
  type LiveTeamPeopleInput,
  type LiveTeamPeoplePrisma,
  type LiveTeamPersonWithName,
} from '@nessie/team-admin'
import type { UoaSessionIdentity } from '@nessie/schemas'
import Fastify, { type FastifyInstance } from 'fastify'

import { REFRESH_COOKIE_NAME } from '../src/lib/refresh-cookie.js'
import { registerAuthAccountsRoute, SIGNED_IN_ACCOUNTS_PATH } from '../src/routes/auth-accounts.js'
import { hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import {
  clearUoaTeamDirectoryCache,
  rememberUoaTeamDirectory,
} from '../src/services/uoa-directory-cache.js'

// `GET /api/auth/accounts`: the accounts one browser is signed into, read from
// the refresh cookies it presented without consuming any of them.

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

const UOA_ADA: UoaSessionIdentity = {
  organizationId: 'uoa-org-ada', subject: 'uoa-subject-ada', teamId: 'uoa-team-ada', tokenVersion: 8,
}
const UOA_WORK: UoaSessionIdentity = {
  organizationId: 'uoa-org-work', subject: 'uoa-subject-work', teamId: 'uoa-team-work', tokenVersion: 3,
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

type UoaSessionFixture = { familyId: string; identity: UoaSessionIdentity; person: Person }

const createFakePrisma = (tokens: TokenRow[], options: { uoaSessions?: UoaSessionFixture[] } = {}) => {
  const people = [ADA, ADA_WORK]
  const person = (id: string) => people.find((candidate) => candidate.id === id)
  const uoaSession = (familyId: string) => options.uoaSessions?.find((entry) => entry.familyId === familyId)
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
              email: options.uoaSessions?.some((session) => session.person.id === found.id) ? null : found.email,
              displayName: options.uoaSessions?.some((session) => session.person.id === found.id)
                ? null : found.displayName,
              avatarUrl: null,
              tokenVersion: 0,
              organizationMembers: [{ organizationId: found.org, role: 'owner' }],
              projectMembers: [{ projectId: found.project }],
              teamMembers: [{ teamId: found.team }],
            }
          : null
      },
    },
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
        const session = uoaSession(where.familyId)
        return session && row
          ? {
              familyId: row.familyId,
              userId: row.userId,
              providerId: 'uoa',
              subject: session.identity.subject,
              organizationId: session.identity.organizationId,
              teamId: session.identity.teamId,
              tokenVersion: session.identity.tokenVersion,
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
      findFirst: async ({ where }: { where: { externalOrgId: string; externalTeamId: string } }) => {
        const session = options.uoaSessions?.find((entry) =>
          entry.identity.organizationId === where.externalOrgId
          && entry.identity.teamId === where.externalTeamId)
        return session ? {
          id: session.person.team,
          projectId: session.person.project,
          project: { id: session.person.project, organizationId: session.person.org },
        } : null
      },
      findMany: async () => [],
    },
    productAccountLink: {
      findUnique: async ({ where }: { where: { organizationId_userId_productSlug: { userId: string } } }) => {
        const session = options.uoaSessions?.find((entry) =>
          entry.person.id === where.organizationId_userId_productSlug.userId)
        return session ? {
          id: `link-${session.identity.subject}`,
          status: 'linked',
          uoaSub: session.identity.subject,
          uoaTokenVersion: session.identity.tokenVersion,
        } : null
      },
    },
  }
}

const buildApp = async (
  prisma: ReturnType<typeof createFakePrisma>,
  readTeamPeople?: typeof listLiveTeamPeopleWithNames,
): Promise<FastifyInstance> => {
  const app = Fastify({ logger: false })
  await app.register(cookie)
  registerAuthAccountsRoute(app, {
    allowedCorsOrigins: new Set([APP]),
    config: { mode: 'selfHosted' } as NessieConfig,
    prisma: prisma as never,
    teamHostBaseDomain: undefined,
    uoaDirectoryRefreshDeps: { settings: null },
    ...(readTeamPeople ? { readTeamPeople } : {}),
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

test('each UOA account uses its own live identity for profile, not scrubbed local columns', async () => {
  clearUoaTeamDirectoryCache()
  const ada = tokenRow('uoa-raw-a', ADA, { providerId: 'uoa', providerType: 'uoa' })
  const work = tokenRow('uoa-raw-b', ADA_WORK, { providerId: 'uoa', providerType: 'uoa' })
  const sessions = [
    { familyId: ada.familyId, identity: UOA_ADA, person: ADA },
    { familyId: work.familyId, identity: UOA_WORK, person: ADA_WORK },
  ]
  for (const session of sessions) {
    rememberUoaTeamDirectory(session.person.id, {
      entries: [{
        organizationId: session.identity.organizationId,
        teamId: session.identity.teamId,
        label: session.person.displayName,
        orgName: `${session.person.displayName} Co`,
      }],
      pendingInvites: [],
    })
  }
  const prisma = createFakePrisma([ada, work], { uoaSessions: sessions })
  const lookups: Array<{ subject: string; organizationId: string; teamId: string; userId?: string }> = []
  let localProfileReads = 0
  const originalUserFindUnique = prisma.user.findUnique
  prisma.user.findUnique = async (input) => {
    localProfileReads += 1
    return originalUserFindUnique(input)
  }
  const readTeamPeople = async (
    _prisma: LiveTeamPeoplePrisma,
    input: LiveTeamPeopleInput,
  ): Promise<LiveTeamPersonWithName[]> => {
    assert.ok(input.uoaIdentity)
    lookups.push({
      subject: input.uoaIdentity.subject,
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.userId,
    })
    const session = sessions.find((entry) => entry.identity.subject === input.uoaIdentity?.subject)
    if (!session || input.userId !== session.person.id) return []
    return [{
      userId: session.person.id,
      displayName: `Live ${session.identity.subject}`,
      email: `${session.identity.subject}@live.example`,
      avatarImageUrl: null,
      orgRole: 'member',
      teamRole: 'member',
    }]
  }
  const app = await buildApp(prisma, readTeamPeople)
  try {
    const response = await list(app, `${REFRESH_COOKIE_NAME}=uoa-raw-a; ${REFRESH_COOKIE_NAME}_${SLOT_B}=uoa-raw-b`)
    assert.equal(response.statusCode, 200)
    const accounts = response.json().data.accounts as Array<{
      auth: { providerType: string }
      context: { organizationId: string; teamId: string }
      memberships?: unknown[]
      slot: string | null
      user: { displayName: string | null; email: string | null }
      uoaTeams?: Array<{ active: boolean; label: string; teamId: string }>
    }>
    assert.deepEqual(accounts.map((account) => [
      account.slot, account.user.displayName, account.user.email,
      account.context.organizationId, account.context.teamId,
    ]), [
      [null, `Live ${UOA_ADA.subject}`, `${UOA_ADA.subject}@live.example`, ORG_A, TEAM_A],
      [SLOT_B, `Live ${UOA_WORK.subject}`, `${UOA_WORK.subject}@live.example`, ORG_B, TEAM_B],
    ])
    assert.ok(accounts.every((account) => account.auth.providerType === 'uoa' && account.memberships === undefined))
    assert.deepEqual(lookups
      .map(({ subject, organizationId, teamId, userId }) => [subject, organizationId, teamId, userId])
      .sort(([leftSubject], [rightSubject]) => String(leftSubject).localeCompare(String(rightSubject))), [
      [UOA_ADA.subject, ORG_A, TEAM_A, ADA.id],
      [UOA_WORK.subject, ORG_B, TEAM_B, ADA_WORK.id],
    ])
    assert.equal(localProfileReads, 0, 'bound UOA account rows are not profile sources')
    assert.equal(response.headers['set-cookie'], undefined)
    assert.deepEqual(accounts[1]?.uoaTeams?.map((team) => [team.teamId, team.label, team.active]), [
      ['uoa-team-work', 'Ada Work', true],
    ])
  } finally {
    clearUoaTeamDirectoryCache()
    await app.close()
  }
})

test('a UOA roster outage does not mark the live cookie ended or read a local profile', async () => {
  clearUoaTeamDirectoryCache()
  const row = tokenRow('uoa-profile-down', ADA_WORK, { providerId: 'uoa', providerType: 'uoa' })
  const sessions = [{ familyId: row.familyId, identity: UOA_WORK, person: ADA_WORK }]
  rememberUoaTeamDirectory(ADA_WORK.id, {
    entries: [{ organizationId: UOA_WORK.organizationId, teamId: UOA_WORK.teamId, label: 'Work', orgName: 'Work Co' }],
    pendingInvites: [],
  })
  const prisma = createFakePrisma([row], { uoaSessions: sessions })
  let localProfileReads = 0
  const originalUserFindUnique = prisma.user.findUnique
  prisma.user.findUnique = async (input) => {
    localProfileReads += 1
    return originalUserFindUnique(input)
  }
  const app = await buildApp(prisma, async () => { throw new UoaRosterUnavailableError('temporary outage') })
  try {
    const response = await list(app, `${REFRESH_COOKIE_NAME}_${SLOT_B}=uoa-profile-down`)
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data.accounts, [])
    assert.equal(localProfileReads, 0)
    assert.equal(response.headers['set-cookie'], undefined)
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
