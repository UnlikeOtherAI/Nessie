import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PinnedFetch } from '@nessie/runtime'

import { registerTeamMembersRoutes } from '../src/routes/team-members.js'
import { clearTeamRosterSubjectCache } from '../src/services/uoa-roster-subjects.js'

/**
 * The subject-keyed avatar relay. The interesting property is the gate in front
 * of it: UOA's `/domain/users/:sub/avatar` answers for every subject the domain
 * hash can see, so a subject outside this team's roster must be refused
 * *before* any avatar call is made — asserted from both sides here (the stub
 * fails the test if it is asked, and the recorded calls are checked after).
 */

const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'
const localTeamId = '00000000-0000-4000-8000-000000000004'
const userId = '00000000-0000-4000-8000-00000000000a'
const externalOrgId = 'org_acme'
const externalTeamId = 'team_design'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const uoaEnv = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from('unused').toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
}

const withUoaEnv = async (run: () => Promise<void>): Promise<void> => {
  const previous = { ...process.env }
  Object.assign(process.env, uoaEnv)
  // The roster subject set is cached per team; each test drives its own
  // upstream stub, so none of them may inherit another's roster.
  clearTeamRosterSubjectCache()
  try {
    await run()
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key]
    }
    Object.assign(process.env, previous)
    clearTeamRosterSubjectCache()
  }
}

type TeamRow = {
  id: string
  organizationId: string
  externalOrgId: string | null
  externalTeamId: string | null
}

const teams: TeamRow[] = [
  { id: teamId, organizationId, externalOrgId, externalTeamId: externalTeamId },
  { id: localTeamId, organizationId, externalOrgId: null, externalTeamId: null },
]

const makePrisma = (): PrismaClient =>
  ({
    team: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; project: { organizationId: string } }
      }) => {
        const team = teams.find(
          (candidate) =>
            candidate.id === where.id
            && candidate.organizationId === where.project.organizationId,
        )
        return team
          ? { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
          : null
      },
    },
  }) as unknown as PrismaClient

const actorContextFor = (
  roles: string[],
  overrides: { teamId?: string } = {},
): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles },
  tenant: { organizationId, projectId, teamId: overrides.teamId ?? teamId },
  actionContext: { requestId: 'req-team-member-avatar' },
})

type StubCall = { url: string; method: string; authorization?: string }

const stubFetch = (
  calls: StubCall[],
  respond: (call: StubCall) => Response,
): PinnedFetch =>
  (async (url: URL, init) => {
    const headers = new Headers(init?.headers as HeadersInit)
    const call: StubCall = {
      url: url.toString(),
      method: init?.method ?? 'GET',
      authorization: headers.get('authorization') ?? undefined,
    }
    calls.push(call)
    return respond(call)
  }) as PinnedFetch

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const relayDeps = (calls: StubCall[], respond: (call: StubCall) => Response) => ({
  fetchImpl: stubFetch(calls, respond),
  // Egress is IP-pinned; stub DNS so the pinned transport still runs.
  resolveHost: async () => ['93.184.216.34'],
})

const forbidUpstream = (message: string) => ({
  fetchImpl: (async () => {
    assert.fail(message)
  }) as unknown as PinnedFetch,
  resolveHost: async () => ['93.184.216.34'],
})

// The guard reuses the paged, active team roster that the Members page reads.
// It must not regress to the retired team-detail + org-members join.
const activeTeamRoster = {
  data: [
    {
      subject: 'usr_ada',
      identity: { displayName: 'Ada Lovelace', email: 'ada@acme.test' },
      teamRole: 'owner',
      status: 'ACTIVE',
    },
    {
      subject: 'usr_grace',
      identity: { displayName: 'Grace Hopper', email: 'grace@acme.test' },
      teamRole: 'member',
      status: 'ACTIVE',
    },
  ],
}

const isAvatarCall = (call: StubCall): boolean => call.url.includes('/domain/users/')

const rosterResponse = (call: StubCall): Response => {
  const url = new URL(call.url)
  assert.equal(
    url.pathname,
    `/org/organisations/${externalOrgId}/teams/${externalTeamId}/members`,
  )
  assert.equal(url.searchParams.get('status'), 'ACTIVE')
  assert.equal(url.searchParams.get('limit'), '100')
  return json(activeTeamRoster)
}

const makeApp = (
  actorContext: AuthorizedActionContext,
  deps: Parameters<typeof registerTeamMembersRoutes>[2],
) => {
  const app = Fastify({ logger: false })
  registerTeamMembersRoutes(
    app,
    {
      prisma: makePrisma(),
      requireActorContext: () => actorContext,
    } as unknown as Parameters<typeof registerTeamMembersRoutes>[1],
    deps,
  )
  return app
}

const avatarUrl = (uoaSub: string): string =>
  `https://uoa.test/domain/users/${uoaSub}/avatar?domain=nessie.test`

test('a roster member’s avatar is relayed to any member of the team', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = makeApp(
      actorContextFor(['member']),
      relayDeps(calls, (call) =>
        (isAvatarCall(call)
          ? new Response(PNG_BYTES, {
            headers: { 'content-type': 'image/png', 'x-uoa-avatar-source': 'uploaded' },
          })
          : rosterResponse(call))),
    )

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/identity/team/members/usr_grace/avatar',
      })

      assert.equal(response.statusCode, 200)
      assert.deepEqual(response.rawPayload, PNG_BYTES)
      assert.equal(response.headers['content-type'], 'image/png')
      assert.equal(response.headers['x-content-type-options'], 'nosniff')
      assert.equal(response.headers['content-security-policy'], "default-src 'none'")
      assert.equal(response.headers['cache-control'], 'private, max-age=300')
      assert.equal(response.headers['x-uoa-avatar-source'], 'uploaded')

      const avatarCalls = calls.filter(isAvatarCall)
      assert.equal(avatarCalls.length, 1)
      assert.equal(avatarCalls[0]?.url, avatarUrl('usr_grace'))
      assert.match(avatarCalls[0]?.authorization ?? '', /^Bearer [0-9a-f]{64}$/)
    } finally {
      await app.close()
    }
  })
})

test('a bitmap-only member picker gets WebP for the same authorized SVG without changing the original', async () => {
  await withUoaEnv(async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle fill="red" cx="32" cy="32" r="24"/></svg>'
    const app = makeApp(
      actorContextFor(['member']),
      relayDeps([], (call) => isAvatarCall(call)
        ? new Response(svg, { headers: { 'content-type': 'image/svg+xml', 'x-uoa-avatar-source': 'generated' } })
        : rosterResponse(call)),
    )
    try {
      const url = '/api/v1/identity/team/members/usr_grace/avatar'
      const raster = await app.inject({ method: 'GET', url: url + '?format=raster' })
      assert.equal(raster.statusCode, 200)
      assert.equal(raster.headers['content-type'], 'image/webp')
      assert.equal(raster.headers['x-uoa-avatar-source'], 'generated')
      assert.equal(raster.headers['cache-control'], 'private, max-age=300')
      assert.equal(raster.rawPayload.toString('ascii', 8, 12), 'WEBP')
      const original = await app.inject({ method: 'GET', url })
      assert.match(String(original.headers['content-type']), /^image\/svg\+xml/)
      assert.equal(original.body, svg)
    } finally {
      await app.close()
    }
  })
})

test('a subject outside the roster is a 404 and never reaches the avatar endpoint', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = makeApp(
      actorContextFor(['member']),
      relayDeps(calls, (call) => {
        // Side one: the relay must not be dialled at all for a foreign subject.
        if (isAvatarCall(call)) assert.fail(`a non-member subject reached ${call.url}`)
        return rosterResponse(call)
      }),
    )

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/identity/team/members/usr_outsider/avatar',
      })

      assert.equal(response.statusCode, 404)
      assert.equal(response.json().error.code, 'AVATAR_NOT_FOUND')
      assert.equal(response.headers['cache-control'], 'private, max-age=300')
      // Side two: only the one canonical roster read was made.
      assert.deepEqual(calls.filter(isAvatarCall), [])
      assert.equal(calls.length, 1)
    } finally {
      await app.close()
    }
  })
})

test('the roster read behind the check is asked once per team, not once per row', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = makeApp(
      actorContextFor(['member']),
      relayDeps(calls, (call) =>
        (isAvatarCall(call)
          ? new Response(PNG_BYTES, { headers: { 'content-type': 'image/png' } })
          : rosterResponse(call))),
    )

    try {
      const responses = await Promise.all(
        ['usr_ada', 'usr_grace'].map((uoaSub) =>
          app.inject({ method: 'GET', url: `/api/v1/identity/team/members/${uoaSub}/avatar` })),
      )

      for (const response of responses) assert.equal(response.statusCode, 200)
      assert.equal(calls.filter(isAvatarCall).length, 2)
      // One roster call total, shared by both rows.
      assert.equal(calls.filter((call) => !isAvatarCall(call)).length, 1)
    } finally {
      await app.close()
    }
  })
})

test('a team with no UOA team 404s the avatar without reaching UOA', async () => {
  await withUoaEnv(async () => {
    const app = makeApp(
      actorContextFor(['owner'], { teamId: localTeamId }),
      forbidUpstream('an unlinked team must not reach UOA'),
    )

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/identity/team/members/usr_ada/avatar',
      })

      assert.equal(response.statusCode, 404)
      assert.equal(response.json().error.code, 'TEAM_NOT_LINKED')
      assert.equal(response.headers['cache-control'], 'private, max-age=300')
    } finally {
      await app.close()
    }
  })
})

test('the member avatar route is inert when UOA is not configured', async () => {
  const previous = process.env.UOA_DOMAIN
  delete process.env.UOA_DOMAIN
  clearTeamRosterSubjectCache()
  const app = makeApp(
    actorContextFor(['owner']),
    forbidUpstream('an unconfigured deployment must not call UOA'),
  )

  try {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/identity/team/members/usr_ada/avatar',
    })

    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'TEAM_NOT_LINKED')
  } finally {
    if (previous === undefined) delete process.env.UOA_DOMAIN
    else process.env.UOA_DOMAIN = previous
    clearTeamRosterSubjectCache()
    await app.close()
  }
})

test('an avatar upstream failure is a 502, not a missing picture', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = makeApp(
      actorContextFor(['member']),
      relayDeps(calls, (call) =>
        (isAvatarCall(call) ? new Response('boom', { status: 503 }) : rosterResponse(call))),
    )

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/identity/team/members/usr_ada/avatar',
      })

      assert.equal(response.statusCode, 502)
      assert.equal(response.json().error.code, 'UOA_AVATAR_UNAVAILABLE')
    } finally {
      await app.close()
    }
  })
})

test('an unreadable roster is a 502, never a silent "not a member"', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = makeApp(
      actorContextFor(['member']),
      relayDeps(calls, (call) => {
        if (isAvatarCall(call)) assert.fail('an unreadable roster must not reach the avatar relay')
        return new Response('gateway', { status: 503 })
      }),
    )

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/identity/team/members/usr_ada/avatar',
      })

      assert.equal(response.statusCode, 502)
      assert.equal(response.json().error.code, 'UOA_DIRECTORY_UNAVAILABLE')

      // A failed roster read is not cached: the next request tries again.
      const retryCalls = calls.length
      await app.inject({ method: 'GET', url: '/api/v1/identity/team/members/usr_ada/avatar' })
      assert.ok(calls.length > retryCalls)
    } finally {
      await app.close()
    }
  })
})

test('a subject UOA has no picture for falls back to initials via a cacheable 404', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = makeApp(
      actorContextFor(['member']),
      relayDeps(calls, (call) =>
        (isAvatarCall(call) ? new Response(null, { status: 404 }) : rosterResponse(call))),
    )

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/identity/team/members/usr_ada/avatar',
      })

      assert.equal(response.statusCode, 404)
      assert.equal(response.json().error.code, 'AVATAR_NOT_FOUND')
      assert.equal(response.headers['cache-control'], 'private, max-age=300')
    } finally {
      await app.close()
    }
  })
})
