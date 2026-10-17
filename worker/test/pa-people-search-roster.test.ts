import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { PinnedFetch } from '@nessie/runtime'

import {
  clearPeopleSearchRosterCache,
  runPeopleSearchTool,
} from '../src/run/pa-tools/people.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

const ORGANIZATION_ID = '20000000-0000-4000-8000-000000000001'
const TEAM_ID = '20000000-0000-4000-8000-000000000002'
const CHANNEL_ID = '20000000-0000-4000-8000-000000000003'
const USER_ID = '20000000-0000-4000-8000-000000000004'
const EXTERNAL_ORG_ID = 'org_acme'
const EXTERNAL_TEAM_ID = 'team_design'
const uoaPrivateKeyPem = String(
  crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'pem',
    type: 'pkcs8',
  }),
)

const uoaEnv = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(uoaPrivateKeyPem).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
}

const withUoaEnv = async (run: () => Promise<void>): Promise<void> => {
  const previous = { ...process.env }
  Object.assign(process.env, uoaEnv)
  try {
    await run()
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key]
    }
    Object.assign(process.env, previous)
  }
}

type PrismaCalls = {
  localSearches: number
  principalReads: string[][]
  localTeamIds: string[]
  localRequiresActiveOrganizationMember: boolean
}

/**
 * The stub distinguishes the two `user.findMany` shapes structurally: the
 * local-mode search filters on `organizationMembers`, the UOA path joins on
 * `uoaSub` — so the tests can assert which directory actually answered.
 */
const makePrisma = (
  calls: PrismaCalls,
  options: {
    externalOrgId: string | null
    externalTeamId: string | null
    organizationExternalOrgId?: string | null
    teamExternalOrgId?: string | null
    linkedUsers?: { id: string; uoaSub: string }[]
    localPeople?: { id: string; displayName: string; email: string; teamIds: string[]; active: boolean }[]
  },
): PrismaClient =>
  ({
    organization: {
      findUnique: async () => ({ externalOrgId: options.organizationExternalOrgId ?? options.externalOrgId }),
    },
    channel: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        assert.equal(where.id, CHANNEL_ID)
        return { teamId: TEAM_ID }
      },
    },
    organizationPrincipal: {
      findMany: async ({ where }: { where: { organizationId: string; uoaSub: { in: string[] } } }) => {
        assert.equal(where.organizationId, ORGANIZATION_ID)
        calls.principalReads.push(where.uoaSub.in)
        return (options.linkedUsers ?? []).filter((user) => where.uoaSub.in.includes(user.uoaSub))
          .map(({ id, uoaSub }) => ({ userId: id, uoaSub }))
      },
    },
    team: {
      findFirst: async () => ({
        externalOrgId: options.teamExternalOrgId ?? options.externalOrgId,
        externalTeamId: options.externalTeamId,
      }),
    },
    user: {
      findMany: async ({ where }: {
        where: { uoaSub?: { in: string[] }; organizationMembers?: { some?: { deactivatedAt?: null } };
          teamMembers?: { some?: { teamId?: string } } }
      }) => {
        if (where.uoaSub) {
          assert.fail('UOA subject lookup must use the organization principal, not a local user profile')
        }
        calls.localSearches += 1
        const teamId = where.teamMembers?.some?.teamId
        if (teamId) calls.localTeamIds.push(teamId)
        calls.localRequiresActiveOrganizationMember = where.organizationMembers?.some?.deactivatedAt === null
        return (options.localPeople ?? [{ id: USER_ID, displayName: 'Local Lena', email: 'lena@local.test',
          teamIds: [TEAM_ID], active: true }])
          .filter((person) => (!teamId || person.teamIds.includes(teamId))
            && (!calls.localRequiresActiveOrganizationMember || person.active))
          .map(({ id, displayName, email }) => ({ id, displayName, email,
            organizationMembers: [{ role: 'member' }] }))
      },
    },
  }) as unknown as PrismaClient

const makeContext = (prisma: PrismaClient): BuiltinToolRuntimeContext =>
  ({
    agentId: '20000000-0000-4000-8000-00000000000e',
    agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: USER_ID, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: ORGANIZATION_ID },
      actionContext: {
        requestId: 'req-people-search',
        uoaIdentity: {
          organizationId: EXTERNAL_ORG_ID,
          subject: 'usr_ada',
          teamId: EXTERNAL_TEAM_ID,
          tokenVersion: 7,
        },
      },
    },
    channel: { id: CHANNEL_ID, organizationId: ORGANIZATION_ID },
    prisma,
  }) as unknown as BuiltinToolRuntimeContext

// `people_search` reads the same paged, active-member endpoint as the Members
// page. It must not revive the retired team-detail + org-roster join.
const activeTeamRoster = {
  data: [
    {
      subject: 'usr_ada',
      identity: { displayName: 'Ada Lovelace', email: 'ada@acme.test' },
      teamRole: 'owner',
      status: 'ACTIVE',
    },
  ],
}

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const rosterDeps = (urls: string[], respond: (url: string) => Response) => ({
  fetchImpl: (async (url: URL) => {
    urls.push(url.toString())
    return respond(url.toString())
  }) as PinnedFetch,
  resolveHost: async () => ['93.184.216.34'],
})

const respondRoster = (url: string): Response => {
  const rosterUrl = new URL(url)
  assert.equal(
    rosterUrl.pathname,
    `/org/organisations/${EXTERNAL_ORG_ID}/teams/${EXTERNAL_TEAM_ID}/members`,
  )
  assert.equal(rosterUrl.searchParams.get('status'), 'ACTIVE')
  assert.equal(rosterUrl.searchParams.get('limit'), '100')
  return json(activeTeamRoster)
}

test('a UOA-linked team answers from the UOA roster, not local rows', async () => {
  await withUoaEnv(async () => {
    clearPeopleSearchRosterCache()
    const calls: PrismaCalls = { localSearches: 0, principalReads: [], localTeamIds: [],
      localRequiresActiveOrganizationMember: false }
    const prisma = makePrisma(calls, {
      externalOrgId: EXTERNAL_ORG_ID,
      externalTeamId: EXTERNAL_TEAM_ID,
      linkedUsers: [{ id: USER_ID, uoaSub: 'usr_ada' }],
    })
    const urls: string[] = []

    const result = await runPeopleSearchTool(
      makeContext(prisma),
      'ada',
      10,
      rosterDeps(urls, respondRoster),
    )

    assert.equal(urls.length, 1)
    assert.match(result.outputPreview, /UnlikeOtherAI team roster/)
    assert.match(result.outputPreview, /Ada Lovelace \(you\) <ada@acme\.test>/)
    assert.match(result.outputPreview, /uoaSub=usr_ada/)
    assert.match(result.outputPreview, /userId=20000000-0000-4000-8000-000000000004/)
    assert.match(result.outputPreview, /role=owner/)
    assert.match(result.outputPreview, /status=ACTIVE/)
    assert.equal(calls.localSearches, 0)
    assert.deepEqual(calls.principalReads, [['usr_ada']])
  })
})

test('an active roster row without a returned role does not invent member standing', async () => {
  await withUoaEnv(async () => {
    clearPeopleSearchRosterCache()
    const calls: PrismaCalls = { localSearches: 0, principalReads: [], localTeamIds: [],
      localRequiresActiveOrganizationMember: false }
    const prisma = makePrisma(calls, {
      externalOrgId: EXTERNAL_ORG_ID,
      externalTeamId: EXTERNAL_TEAM_ID,
    })
    const result = await runPeopleSearchTool(makeContext(prisma), 'ada', 10, {
      fetchImpl: (async () => json({ data: [{ subject: 'usr_ada',
        identity: { displayName: 'Ada Lovelace' }, status: 'ACTIVE' }] })) as unknown as PinnedFetch,
      resolveHost: async () => ['93.184.216.34'],
    })

    assert.match(result.outputPreview, /Ada Lovelace/)
    assert.doesNotMatch(result.outputPreview, /role=/)
    assert.equal(calls.localSearches, 0)
  })
})

test('the roster is cached briefly per (org, team) across repeated calls', async () => {
  await withUoaEnv(async () => {
    clearPeopleSearchRosterCache()
    const calls: PrismaCalls = { localSearches: 0, principalReads: [], localTeamIds: [],
      localRequiresActiveOrganizationMember: false }
    const prisma = makePrisma(calls, {
      externalOrgId: EXTERNAL_ORG_ID,
      externalTeamId: EXTERNAL_TEAM_ID,
    })
    const urls: string[] = []
    const deps = rosterDeps(urls, respondRoster)

    const first = await runPeopleSearchTool(makeContext(prisma), 'ada', 10, deps)
    const second = await runPeopleSearchTool(makeContext(prisma), 'lovelace', 10, deps)

    // Two searches, one upstream roster read.
    assert.equal(urls.length, 1)
    assert.match(first.outputPreview, /Ada Lovelace/)
    assert.match(second.outputPreview, /Ada Lovelace/)
    assert.match(second.outputPreview, /status=ACTIVE/)
  })
})

test('a configured UOA deployment does not fall back to local people for an unbound team', async () => {
  await withUoaEnv(async () => {
    clearPeopleSearchRosterCache()
    const calls: PrismaCalls = { localSearches: 0, principalReads: [], localTeamIds: [],
      localRequiresActiveOrganizationMember: false }
    const prisma = makePrisma(calls, {
      externalOrgId: null,
      externalTeamId: null,
    })
    const urls: string[] = []

    await assert.rejects(runPeopleSearchTool(
      makeContext(prisma),
      'lena',
      10,
      rosterDeps(urls, () => {
        throw new Error('an unbound team must not reach UOA')
      }),
    ), /local profiles are unavailable/)

    assert.equal(urls.length, 0)
    assert.equal(calls.localSearches, 0)
  })
})

test('a deployment without UOA credentials uses current local team membership only', async () => {
  clearPeopleSearchRosterCache()
  assert.equal(process.env.UOA_DOMAIN, undefined)
  const calls: PrismaCalls = { localSearches: 0, principalReads: [], localTeamIds: [],
    localRequiresActiveOrganizationMember: false }
  const prisma = makePrisma(calls, {
    externalOrgId: null,
    externalTeamId: null,
    localPeople: [
      { id: USER_ID, displayName: 'Local Lena', email: 'lena@local.test', teamIds: [TEAM_ID], active: true },
      { id: 'other-team-user', displayName: 'Other Team Leo', email: 'leo@local.test',
        teamIds: ['other-team'], active: true },
      { id: 'inactive-user', displayName: 'Inactive Isla', email: 'isla@local.test',
        teamIds: [TEAM_ID], active: false },
    ],
  })

  const result = await runPeopleSearchTool(makeContext(prisma), 'lena', 10, {
    fetchImpl: (async () => {
      throw new Error('an unconfigured deployment must not reach UOA')
    }) as unknown as PinnedFetch,
  })

  assert.equal(calls.localSearches, 1)
  assert.deepEqual(calls.localTeamIds, [TEAM_ID])
  assert.equal(calls.localRequiresActiveOrganizationMember, true)
  assert.deepEqual(calls.principalReads, [])
  assert.match(result.outputPreview, /Local Lena/)
  assert.doesNotMatch(result.outputPreview, /Other Team Leo|Inactive Isla/)
})

test('a bound tenant with an incomplete team mapping never falls back to local profiles', async () => {
  await withUoaEnv(async () => {
    clearPeopleSearchRosterCache()
    const calls: PrismaCalls = { localSearches: 0, principalReads: [], localTeamIds: [],
      localRequiresActiveOrganizationMember: false }
    for (const mapping of [
      { externalOrgId: null, externalTeamId: null },
      { externalOrgId: EXTERNAL_ORG_ID, externalTeamId: EXTERNAL_TEAM_ID,
        teamExternalOrgId: 'org_other' },
    ]) {
      const prisma = makePrisma(calls, {
        ...mapping,
        organizationExternalOrgId: EXTERNAL_ORG_ID,
      })
      await assert.rejects(runPeopleSearchTool(makeContext(prisma), 'lena'),
        /local profiles are unavailable/)
    }
    assert.equal(calls.localSearches, 0)
  })
})

test('a bound roster cannot be read without UOA configuration', async () => {
  clearPeopleSearchRosterCache()
  assert.equal(process.env.UOA_DOMAIN, undefined)
  const calls: PrismaCalls = { localSearches: 0, principalReads: [], localTeamIds: [],
    localRequiresActiveOrganizationMember: false }
  const prisma = makePrisma(calls, {
    externalOrgId: EXTERNAL_ORG_ID,
    externalTeamId: EXTERNAL_TEAM_ID,
  })

  await assert.rejects(runPeopleSearchTool(makeContext(prisma), 'ada'), /UOA configuration/)
  assert.equal(calls.localSearches, 0)
})

test('a failed UOA read reports failure in words — never a local fallback', async () => {
  await withUoaEnv(async () => {
    clearPeopleSearchRosterCache()
    const calls: PrismaCalls = { localSearches: 0, principalReads: [], localTeamIds: [],
      localRequiresActiveOrganizationMember: false }
    const prisma = makePrisma(calls, {
      externalOrgId: EXTERNAL_ORG_ID,
      externalTeamId: EXTERNAL_TEAM_ID,
    })
    const urls: string[] = []

    await assert.rejects(
      runPeopleSearchTool(
        makeContext(prisma),
        'ada',
        10,
        rosterDeps(urls, () => json({ error: 'nope' }, 503)),
      ),
      (error: Error) => {
        assert.match(error.message, /could not be read/)
        assert.match(error.message, /no local answer/)
        return true
      },
    )
    assert.equal(calls.localSearches, 0)
  })
})

test('an upstream refusal is also reported, not localized', async () => {
  await withUoaEnv(async () => {
    clearPeopleSearchRosterCache()
    const calls: PrismaCalls = { localSearches: 0, principalReads: [], localTeamIds: [],
      localRequiresActiveOrganizationMember: false }
    const prisma = makePrisma(calls, {
      externalOrgId: EXTERNAL_ORG_ID,
      externalTeamId: EXTERNAL_TEAM_ID,
    })
    const urls: string[] = []

    await assert.rejects(
      runPeopleSearchTool(
        makeContext(prisma),
        'ada',
        10,
        rosterDeps(urls, () => json({ error: 'forbidden' }, 403)),
      ),
      /could not be read/,
    )
    assert.equal(calls.localSearches, 0)
  })
})
