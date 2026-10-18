import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PinnedFetch } from '@nessie/runtime'

import { registerOrganizationMembersRoutes } from '../src/routes/organization-members.js'

/**
 * `/api/organization/members` — the ORG-wide roster, resolved from the
 * session's organization (never through a Team row). Mirrors
 * `uoa-team-members.test.ts`'s harness: Fastify + an injected roster
 * egress seam, nothing reaches a live service.
 */

const organizationId = '00000000-0000-4000-8000-000000000001'
const teamId = '00000000-0000-4000-8000-000000000003'
const userId = '00000000-0000-4000-8000-00000000000a'
const externalOrgId = 'org_acme'
const externalTeamId = 'team_design'
const uoaPrivateKeyPem = String(
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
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

let authority: Awaited<ReturnType<typeof createUoaAssuranceFixture>> | undefined

const withUoaEnv = async (run: () => Promise<void>): Promise<void> => {
  const previous = { ...process.env }
  Object.assign(process.env, uoaEnv)
  const previousAuthority = authority
  try {
    authority = await createUoaAssuranceFixture({ organizationId: externalOrgId, teamId: externalTeamId,
      subject: 'usr_ada', tokenVersion: 7 }, { authBaseUrl: uoaEnv.UOA_BASE_URL,
      sourceDomain: uoaEnv.UOA_DOMAIN, clientSecret: uoaEnv.UOA_CLIENT_SECRET,
      configUrl: uoaEnv.UOA_CONFIG_URL, kid: uoaEnv.UOA_CONFIG_JWT_KID, privateKeyPem: uoaPrivateKeyPem })
    await run()
  } finally {
    if (authority !== previousAuthority) await authority?.close()
    authority = previousAuthority
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key]
    }
    Object.assign(process.env, previous)
  }
}

const makePrisma = (): PrismaClient =>
  ({
    // The org roster resolves the UOA org from the ORGANIZATION row directly —
    // a fixture with no Team rows at all is the point: this route never joins
    // through a team the way the team roster does.
    organization: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === organizationId ? { externalOrgId } : null,
    },
    // Nobody in this fixture has ever signed in locally, so the local-principal
    // join finds nothing and every row keeps only its UOA subject.
    user: {
      findMany: async () => [],
    },
  }) as unknown as PrismaClient

const actorContextFor = (roles: string[]): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles },
  tenant: { organizationId, projectId: null, teamId },
  actionContext: {
    requestId: 'req-organization-members',
    uoaIdentity: {
      organizationId: externalOrgId,
      subject: 'usr_ada',
      teamId: externalTeamId,
      tokenVersion: 7,
      assuranceCredentialId: authority?.identity.assuranceCredentialId,
    },
  },
})

type StubCall = {
  url: string
  method: string
  hasAccessToken: boolean
  subjectAssertion?: string
  body?: string
}

type Responder = (call: StubCall) => Response

const stubFetch = (calls: StubCall[], respond: Responder): PinnedFetch =>
  {
  const fetch: PinnedFetch = (async (url: URL, init) => {
    const headers = new Headers(init?.headers as HeadersInit)
    calls.push({
      url: url.toString(),
      method: init?.method ?? 'GET',
      // UOA reads a present-but-blank access token as a malformed credential,
      // so the signed-subject path keeps it absent in every form.
      hasAccessToken: headers.has('x-uoa-access-token'),
      subjectAssertion: headers.get('x-uoa-subject-assertion') ?? undefined,
      ...(typeof init?.body === 'string' ? { body: init.body } : {}),
    })
    return respond(calls[calls.length - 1]!)
  }) as PinnedFetch
  return authority ? authority.depsFor((url: URL, init?: RequestInit) => fetch(url, init)).fetchImpl : fetch
}

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const rosterDeps = (calls: StubCall[], respond: Responder, orgRole = 'admin') => ({
  assuranceResolver: authority?.resolver,
  fetchImpl: stubFetch(calls, (call) => new URL(call.url).pathname === '/org/me'
    ? json({ ok: true, org: { org_id: externalOrgId, org_role: orgRole } })
    : respond(call)),
  // The egress is IP-pinned; stub DNS so the pinned transport still runs.
  resolveHost: async () => ['93.184.216.34'],
})

const forbidUpstream = (message: string) => ({
  fetchImpl: (async () => {
    assert.fail(message)
  }) as unknown as PinnedFetch,
  resolveHost: async () => ['93.184.216.34'],
})

const makeApp = async (
  actorContext: AuthorizedActionContext,
  deps: Parameters<typeof registerOrganizationMembersRoutes>[2],
) => {
  const app = Fastify({ logger: false })
  registerOrganizationMembersRoutes(
    app,
    {
      prisma: makePrisma(),
      requireActorContext: () => actorContext,
    } as unknown as Parameters<typeof registerOrganizationMembersRoutes>[1],
    deps,
  )
  return app
}

const orgMembers = {
  data: [
    {
      subject: 'usr_ada',
      identity: { displayName: 'Ada Lovelace', email: 'ada@acme.test' },
      role: 'owner',
      status: 'ACTIVE',
    },
    {
      subject: 'usr_grace',
      identity: { displayName: 'Grace Hopper', email: 'grace@acme.test' },
      role: 'member',
      status: 'DEACTIVATED',
    },
  ],
  total: 2,
  meta: { hasMore: false, nextCursor: null, prevCursor: null },
  permissions: {
    addMember: true,
    changeMemberRole: true,
    removeMember: true,
    deactivateMember: true,
    reactivateMember: true,
    viewMemberEmail: true,
  },
}

const base = `https://uoa.test/org/organisations/${externalOrgId}`
const query = `?domain=nessie.test&config_url=${encodeURIComponent(uoaEnv.UOA_CONFIG_URL)}`

test('GET /api/organization/members returns the org-wide roster with org roles', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(
      actorContextFor(['member']),
      rosterDeps(calls, () => json(orgMembers)),
    )

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/organization/members?status=all&limit=25',
      })

      assert.equal(response.statusCode, 200)
      assert.deepEqual(response.json().data.items, [
        {
          uoaSub: 'usr_ada',
          displayName: 'Ada Lovelace',
          email: 'ada@acme.test',
          orgRole: 'owner',
          status: 'ACTIVE',
        },
        {
          uoaSub: 'usr_grace',
          displayName: 'Grace Hopper',
          email: 'grace@acme.test',
          orgRole: 'member',
          status: 'DEACTIVATED',
        },
      ])
      assert.deepEqual(response.json().meta, {
        hasMore: false,
        nextCursor: null,
        prevCursor: null,
        total: 2,
      })

      // A live UOA capability check precedes the ORG-wide roster read.
      assert.deepEqual(
        calls.map((call) => `${call.method} ${call.url}`),
        [
          `GET https://uoa.test/org/me${query}`,
          `GET ${base}/members${query}&status=all&limit=25`,
        ],
      )
      for (const call of calls) {
        assert.equal(call.hasAccessToken, false, 'UOA access tokens are never persisted or forwarded')
        assert.ok(call.subjectAssertion, 'the current UOA subject must be asserted upstream')
      }
    } finally {
      await app.close()
    }
  })
})

test('GET /api/organization/member-invitations maps UOA invite authority to the shared roster capability', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(
      actorContextFor(['member']),
      rosterDeps(calls, () => json({
        data: [{
          email: 'pending@acme.test',
          id: 'invite_pending',
          team: { id: externalTeamId, name: 'Design' },
        }],
        meta: { hasMore: false, nextCursor: null, prevCursor: null },
        permissions: { createInvitation: true, viewPendingInvitations: true },
        total: 1,
      })),
    )

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/organization/member-invitations?limit=25',
      })

      assert.equal(response.statusCode, 200)
      assert.deepEqual(response.json().data.permissions, {
        addMember: true,
        viewPendingInvitations: true,
      })
      assert.deepEqual(
        calls.map((call) => `${call.method} ${call.url}`),
        [
          `GET https://uoa.test/org/me${query}`,
          `GET ${base}/member-invitations${query}&limit=25`,
        ],
      )
    } finally {
      await app.close()
    }
  })
})

test('the org invite dialog receives only UOA-authorized targets and repeats the explicit team submission unchanged', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(
      actorContextFor(['viewer']),
      rosterDeps(calls, (call) =>
        call.method === 'GET'
          ? json({
              data: [{ id: 'team_product', name: 'Product' }],
              total: 1,
              meta: { hasMore: false, nextCursor: null, prevCursor: null },
              permissions: { createInvitation: true },
            })
          : json({ status: 'ok' })),
    )

    try {
      const targets = await app.inject({
        method: 'GET',
        url: '/api/organization/member-invitation-targets?limit=25',
      })
      assert.equal(targets.statusCode, 200)
      assert.deepEqual(targets.json().data.items, [{ id: 'team_product', name: 'Product' }])

      const invitation = await app.inject({
        method: 'POST',
        url: '/api/organization/member-invitations',
        payload: { email: 'new@acme.test', teamId: 'team_product' },
      })
      assert.equal(invitation.statusCode, 200)
      assert.equal(
        calls[1]?.url,
        `${base}/member-invitation-targets${query}&limit=25`,
      )
      assert.equal(
        calls[3]?.url,
        `${base}/teams/team_product/invitations${query}`,
      )
      assert.equal(
        calls[3]?.body,
        JSON.stringify({ email: 'new@acme.test', redirectUrl: uoaEnv.UOA_REDIRECT_URL }),
      )
      assert.ok(calls[3]?.subjectAssertion)

      // UOA owns one actionable invitation for this exact team and normalized
      // email. A repeat reaches that atomic UOA operation unchanged so it can
      // resend rather than Nessie persisting or guessing invitation state.
      const repeated = await app.inject({
        method: 'POST',
        url: '/api/organization/member-invitations',
        payload: { email: 'new@acme.test', teamId: 'team_product' },
      })
      assert.equal(repeated.statusCode, 200)
      assert.equal(calls[5]?.url, `${base}/teams/team_product/invitations${query}`)
      assert.equal(
        calls[5]?.body,
        JSON.stringify({ email: 'new@acme.test', redirectUrl: uoaEnv.UOA_REDIRECT_URL }),
      )
      assert.ok(calls[5]?.subjectAssertion)
    } finally {
      await app.close()
    }
  })
})

test('organization invitations enforce UOA’s 120-character optional name limit before invitation egress', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(
      actorContextFor(['viewer']),
      rosterDeps(calls, () => json({ status: 'ok' })),
    )

    try {
      const accepted = await app.inject({
        method: 'POST',
        url: '/api/organization/member-invitations',
        payload: {
          email: 'new@acme.test',
          name: 'a'.repeat(120),
          teamId: 'team_product',
        },
      })
      assert.equal(accepted.statusCode, 200)
      assert.equal(calls.length, 2)
      assert.equal(
        calls[1]?.body,
        JSON.stringify({
          email: 'new@acme.test',
          name: 'a'.repeat(120),
          redirectUrl: uoaEnv.UOA_REDIRECT_URL,
        }),
      )

      const rejected = await app.inject({
        method: 'POST',
        url: '/api/organization/member-invitations',
        payload: {
          email: 'new@acme.test',
          name: 'a'.repeat(121),
          teamId: 'team_product',
        },
      })
      assert.equal(rejected.statusCode, 400)
      assert.equal(rejected.json().error.code, 'VALIDATION_ERROR')
      // Route validation runs before any UOA authorization or invitation
      // egress, so an invalid payload cannot consume an upstream request.
      assert.equal(calls.length, 2)
    } finally {
      await app.close()
    }
  })
})

test('an organization with no UOA link 404s and never reaches UOA', async () => {
  await withUoaEnv(async () => {
    const custody = await createUoaAssuranceFixture(actorContext.actionContext.uoaIdentity!, {
    authBaseUrl: uoaEnv.UOA_BASE_URL, sourceDomain: uoaEnv.UOA_DOMAIN, clientSecret: uoaEnv.UOA_CLIENT_SECRET,
    configUrl: uoaEnv.UOA_CONFIG_URL, kid: uoaEnv.UOA_CONFIG_JWT_KID, privateKeyPem: uoaPrivateKeyPem })
  actorContext = { ...actorContext, actionContext: { ...actorContext.actionContext, uoaIdentity: custody.identity } }
  deps = { ...deps, assuranceResolver: custody.resolver }
  const app = Fastify({ logger: false })
  app.addHook('onClose', async () => custody.close())
    registerOrganizationMembersRoutes(
      app,
      {
        prisma: {
          organization: { findUnique: async () => ({ externalOrgId: null }) },
          user: { findMany: async () => [] },
        } as unknown as PrismaClient,
        requireActorContext: () => actorContextFor(['owner']),
      } as unknown as Parameters<typeof registerOrganizationMembersRoutes>[1],
      forbidUpstream('an unlinked organization must not reach the UOA org API'),
    )

    try {
      const response = await app.inject({ method: 'GET', url: '/api/organization/members' })
      assert.equal(response.statusCode, 404)
      assert.equal(response.json().error.code, 'ORGANIZATION_NOT_LINKED')
    } finally {
      await app.close()
    }
  })
})

test('a UOA member cannot read the organization roster through Nessie', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(
      actorContextFor(['viewer']),
      rosterDeps(calls, () => json(orgMembers), 'member'),
    )

    try {
      const response = await app.inject({ method: 'GET', url: '/api/organization/members' })
      assert.equal(response.statusCode, 403)
      assert.equal(response.json().error.code, 'ORGANIZATION_ADMIN_REQUIRED')
      assert.deepEqual(calls.map((call) => new URL(call.url).pathname), ['/org/me'])
    } finally {
      await app.close()
    }
  })
})

test('the API accepts UOA administration even when the local projection says viewer', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(
      actorContextFor(['viewer']),
      rosterDeps(calls, () => json({ ok: true })),
    )

    try {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/organization/members/usr_ada/role',
        payload: { role: 'admin' },
      })
      assert.equal(response.statusCode, 200)
      assert.equal(calls.length, 2)
      assert.ok(calls[1]?.subjectAssertion)
    } finally {
      await app.close()
    }
  })
})

test('team access is read from UOA and only writes the selected exact teams', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const access = {
      data: [
        { id: 'team_product', name: 'Product', hasAccess: true },
        { id: 'team_design', name: 'Design', hasAccess: false },
      ],
      permissions: { changeTeamAccess: true },
    }
    const app = await makeApp(
      actorContextFor(['viewer']),
      rosterDeps(calls, (call) => call.method === 'GET' ? json(access) : json({ ok: true })),
    )

    try {
      const read = await app.inject({
        method: 'GET',
        url: '/api/organization/members/usr_grace/teams',
      })
      assert.equal(read.statusCode, 200)
      assert.deepEqual(read.json().data.items, access.data)

      const update = await app.inject({
        method: 'PUT',
        url: '/api/organization/members/usr_grace/teams',
        payload: { teamIds: ['team_design'] },
      })
      assert.equal(update.statusCode, 200)
      assert.deepEqual(
        calls.map((call) => `${call.method} ${call.url} ${call.body ?? ''}`.trim()),
        [
          `GET https://uoa.test/org/me${query}`,
          `GET ${base}/members/usr_grace/teams${query}`,
          `GET https://uoa.test/org/me${query}`,
          `GET ${base}/members/usr_grace/teams${query}`,
          `POST ${base}/teams/team_design/members${query} {"userId":"usr_grace"}`,
          `DELETE ${base}/teams/team_product/members/usr_grace${query}`,
        ],
      )
    } finally {
      await app.close()
    }
  })
})

test('team access never writes a team UOA did not authorize for the caller', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(
      actorContextFor(['viewer']),
      rosterDeps(calls, () => json({
        data: [{ id: 'team_product', name: 'Product', hasAccess: true }],
        permissions: { changeTeamAccess: true },
      })),
    )

    try {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/organization/members/usr_grace/teams',
        payload: { teamIds: ['team_secret'] },
      })

      assert.equal(response.statusCode, 403)
      assert.equal(response.json().error.code, 'ORGANIZATION_MEMBERS_REJECTED')
      assert.equal(
        response.json().error.message,
        "You don't have permission to do this any more. Refresh the page to see what you can change.",
      )
      assert.equal(calls.length, 2)
      assert.deepEqual(calls.map((call) => call.method), ['GET', 'GET'])
    } finally {
      await app.close()
    }
  })
})

test('owners and admins drive the org-role and activation mutations', async () => {
  for (const role of ['owner', 'admin']) {
    await withUoaEnv(async () => {
      const calls: StubCall[] = []
      const app = await makeApp(
        actorContextFor([role]),
        rosterDeps(calls, () => json({ ok: true })),
      )

      try {
        const roleResponse = await app.inject({
          method: 'PUT',
          url: '/api/organization/members/usr_grace/role',
          payload: { role: 'admin' },
        })
        assert.equal(roleResponse.statusCode, 200)

        const deactivateResponse = await app.inject({
          method: 'POST',
          url: '/api/organization/members/usr_grace/deactivate',
        })
        assert.equal(deactivateResponse.statusCode, 200)

        const reactivateResponse = await app.inject({
          method: 'POST',
          url: '/api/organization/members/usr_grace/reactivate',
        })
        assert.equal(reactivateResponse.statusCode, 200)

        assert.deepEqual(
          calls.map((call) => `${call.method} ${call.url} ${call.body ?? ''}`.trim()),
          [
            `GET https://uoa.test/org/me${query}`,
            `PUT ${base}/members/usr_grace${query} {"role":"admin"}`,
            `GET https://uoa.test/org/me${query}`,
            `POST ${base}/members/usr_grace/deactivate${query}`,
            `GET https://uoa.test/org/me${query}`,
            `POST ${base}/members/usr_grace/reactivate${query}`,
          ],
        )
        // No `/teams/` in any path — org-scoped all the way down.
        for (const call of calls) assert.ok(!call.url.includes('/teams/'))
      } finally {
        await app.close()
      }
    })
  }
})

test('an upstream refusal surfaces as a client error, not an outage', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(
      actorContextFor(['owner']),
      rosterDeps(calls, () => json({ error: 'member_not_found' }, 404)),
    )

    try {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/organization/members/usr_ghost/role',
        payload: { role: 'admin' },
      })
      assert.equal(response.statusCode, 404)
      assert.equal(response.json().error.code, 'ORGANIZATION_MEMBERS_REJECTED')
    } finally {
      await app.close()
    }
  })
})
