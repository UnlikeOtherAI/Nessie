import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PinnedFetch } from '@nessie/runtime'

import { withUoaEnv, actorContextFor as originalActor, originalTransport } from './uoa-organization-members-fixture.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerOrganizationRoutes } from '../src/routes/organizations.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { issueSessionToken } from '../src/auth/session.js'

/**
 * Organisation admission strips product context. Renames must use that
 * original person's organisation authority, without a local identity mirror
 * or a selected-team fallback.
 */

const organizationId = '00000000-0000-4000-8000-0000000000d1'
const teamId = '00000000-0000-4000-8000-0000000000d2'
const userId = '00000000-0000-4000-8000-0000000000d3'
const externalOrgId = 'org_acme'
const externalTeamId = 'team_design'

type UpstreamCall = { url: string; method: string; body?: string; subjectAssertion?: string }

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const makeApp = async (options: {
  externalOrgId: string | null
  orgRole?: string
  uoaContextResponse?: () => Response
  respond?: (call: UpstreamCall) => Response
  realAdmission?: boolean
  withoutUoaIdentity?: boolean
}) => {
  const calls: UpstreamCall[] = []
  const updates: Array<Record<string, unknown>> = []
  let canonicalName = 'Ondra Rafaj'
  const organization = {
    conversationalSetupEnabled: false,
    externalOrgId: options.externalOrgId,
    id: organizationId,
    instanceBrand: false,
    logoAttachmentId: null,
    name: options.externalOrgId ? null : canonicalName,
    stripImageMetadata: true,
  }

  const prisma = {
    user: { findUnique: async () => ({ id: userId, tokenVersion: 0, uoaSub: 'usr_ada' }) },
    refreshToken: { findFirst: async () => ({ id: 'active-refresh-token' }) },
    organization: {
      findUnique: async () => organization,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        updates.push(data)
        return { ...organization, ...data }
      },
    },
    organizationMember: {
      findUnique: async () => ({ role: 'admin', deactivatedAt: null }),
    },
    team: {
      findFirst: async () => {
        assert.ok(options.realAdmission, 'the rename handler must never resolve a selected team')
        return { id: teamId, externalOrgId, externalTeamId }
      },
    },
  } as unknown as PrismaClient

  const app = Fastify({ logger: false })
  registerApiErrorHandler(app)
  const routeDeps = {
      prisma,
      fileService: {},
      requireActorContext: (request: import('fastify').FastifyRequest) => {
        if (options.realAdmission) {
          assert.deepEqual(request.actorContext?.tenant, { organizationId })
          assert.equal(request.actorContext?.actionContext.teamId, undefined)
          return request.actorContext
        }
        return ({
          actionContext: {
            requestId: 'request-organisation-rename',
            ...(options.withoutUoaIdentity
              ? {}
              : {
                uoaIdentity: {
                  organizationId: externalOrgId,
                  ...originalActor(['admin']).actionContext.uoaIdentity,
                },
              }),
          },
          actor: { actorId: userId, actorType: 'user', roles: ['admin'] },
          tenant: { organizationId },
        }) as unknown as AuthorizedActionContext
      },
      requireUserActor: () => true,
    } as unknown as Parameters<typeof registerOrganizationRoutes>[1]
  const transport = originalTransport((async (url: URL, init) => {
        const headers = new Headers(init?.headers as HeadersInit)
        const call: UpstreamCall = {
          url: url.toString(),
          method: init?.method ?? 'GET',
          ...(typeof init?.body === 'string' ? { body: init.body } : {}),
          ...(headers.get('x-uoa-subject-assertion')
            ? { subjectAssertion: headers.get('x-uoa-subject-assertion') as string }
            : {}),
        }
        calls.push(call)
        if (new URL(call.url).pathname === '/org/me') return (options.uoaContextResponse ?? (() =>
          json({ ok: true, org: { org_id: externalOrgId, org_role: options.orgRole ?? 'admin',
            teams: [externalTeamId], team_roles: { [externalTeamId]: 'admin' },
            team_directory: [{ orgId: externalOrgId, teamId: externalTeamId,
              name: 'Design', orgName: canonicalName }] } })))()
        const response = (options.respond ?? (() => json({ id: externalOrgId, name: 'UnlikeOtherAI' })))(call)
        if (response.ok && call.method === 'PUT') canonicalName = (await response.clone().json()).name
        return response
      }) as PinnedFetch)
  let token: string | undefined
  if (options.realAdmission) {
    const secret = 'organization-rename-admission-test'
    token = (await issueSessionToken({ org: organizationId, proj: teamId, team: teamId, sub: userId,
      roles: ['admin'], tv: 0, providerId: 'uoa', providerType: 'uoa',
      uoaIdentity: originalActor(['admin']).actionContext.uoaIdentity }, secret, 3600)).token
    const admit = createRequestAdmission({ authSecret: secret, prisma, getAuthorizationToken,
      isSessionRevokedById: async () => false,
      authorizeUoaRequest: (org, identity) => authorizeUoaRequest(org, identity, transport) })
    app.addHook('preHandler', async (request, reply) => { await admit(request, reply) })
  }
  registerOrganizationRoutes(app, routeDeps, transport)
  return { app, calls, updates, token }
}

const rename = (app: Awaited<ReturnType<typeof makeApp>>['app'], name = 'UnlikeOtherAI') =>
  app.inject({ method: 'PATCH', url: '/api/organizations/current', payload: { name } })

test('renaming a UOA-bound organisation writes to UnlikeOtherAI first', async () => {
  await withUoaEnv(async () => {
    const { app, calls, updates } = await makeApp({ externalOrgId })
    const response = await rename(app)

    assert.equal(response.statusCode, 200)
    assert.ok(calls.length >= 3)
    assert.equal(calls[0]?.method, 'GET')
    assert.match(calls[0]?.url ?? '', /\/org\/me\?/)
    assert.equal(calls[1]?.method, 'PUT')
    assert.match(calls[1]?.url ?? '', /\/org\/organisations\/org_acme\?/)
    assert.deepEqual(JSON.parse(calls[1]?.body ?? '{}'), { name: 'UnlikeOtherAI' })
    // UOA authorizes the person, not the tenant: the call carries the signed
    // subject assertion, never a spendable access token.
    assert.ok(calls[1]?.subjectAssertion)
    // Only product settings may be updated; the name remains live UOA data.
    assert.deepEqual(updates, [{}])
    assert.equal(response.json().data.name, 'UnlikeOtherAI')
    assert.equal(response.json().data.nameManagedExternally, true)
  })
})

test('a refusal from UnlikeOtherAI leaves the local name untouched', async () => {
  await withUoaEnv(async () => {
    const { app, calls, updates } = await makeApp({
      externalOrgId,
      respond: () => json({ code: 'INSUFFICIENT_ORG_ROLE' }, 403),
    })
    const response = await rename(app)

    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error.code, 'ORGANIZATION_RENAME_REJECTED')
    assert.equal(calls.length, 2)
    assert.deepEqual(updates, [])
  })
})

test('an unreachable UnlikeOtherAI leaves the local name untouched', async () => {
  await withUoaEnv(async () => {
    const { app, updates } = await makeApp({
      externalOrgId,
      respond: () => json({ error: 'boom' }, 503),
    })
    const response = await rename(app)

    assert.equal(response.statusCode, 502)
    assert.equal(response.json().error.code, 'UOA_DIRECTORY_UNAVAILABLE')
    assert.deepEqual(updates, [])
  })
})

test('a session with no UOA identity cannot rename a UOA-bound organisation', async () => {
  await withUoaEnv(async () => {
    const { app, calls, updates } = await makeApp({ externalOrgId, withoutUoaIdentity: true })
    const response = await rename(app)

    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error.code, 'ORGANIZATION_ADMIN_REQUIRED')
    assert.deepEqual(calls, [])
    assert.deepEqual(updates, [])
  })
})

test('real organisation-only admission reaches rename without selected-team product context', async () => {
  await withUoaEnv(async () => {
    const { app, calls, updates, token } = await makeApp({ externalOrgId, realAdmission: true })
    try {
      const response = await app.inject({ method: 'PATCH', url: '/api/organizations/current',
        headers: { authorization: `Bearer ${token}` }, payload: { name: 'UnlikeOtherAI' } })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().data.name, 'UnlikeOtherAI')
      assert.equal(calls.filter(call => call.method === 'PUT').length, 1)
      assert.deepEqual(updates, [{}], 'the UOA name is never copied locally')
      const reloaded = await app.inject({ url: '/api/organizations/current',
        headers: { authorization: `Bearer ${token}` } })
      assert.equal(reloaded.statusCode, 200, reloaded.body)
      assert.equal(reloaded.json().data.name, 'UnlikeOtherAI')
    } finally { await app.close() }
  })
})

test('a local-mode organisation still renames locally with no upstream call', async () => {
  await withUoaEnv(async () => {
    const { app, calls, updates } = await makeApp({ externalOrgId: null })
    const response = await rename(app, 'Nessie Works')

    assert.equal(response.statusCode, 200)
    assert.deepEqual(calls, [])
    assert.deepEqual(updates, [{ name: 'Nessie Works' }])
    assert.equal(response.json().data.nameManagedExternally, false)
  })
})

test('a UOA member cannot rename an organisation even if the local projection says admin', async () => {
  await withUoaEnv(async () => {
    const { app, calls, updates } = await makeApp({ externalOrgId, orgRole: 'member' })
    const response = await rename(app)

    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error.code, 'ORGANIZATION_ADMIN_REQUIRED')
    assert.equal(calls.length, 1)
    assert.match(calls[0]?.url ?? '', /\/org\/me\?/)
    assert.deepEqual(updates, [])
  })
})

test('the current-organisation response distinguishes UOA denial from an outage', async () => {
  await withUoaEnv(async () => {
    const forbidden = await makeApp({ externalOrgId, orgRole: 'member' })
    const unavailable = await makeApp({
      externalOrgId,
      uoaContextResponse: () => json({ error: 'unavailable' }, 503),
    })

    try {
      const forbiddenResponse = await forbidden.app.inject({ method: 'GET', url: '/api/organizations/current' })
      const unavailableResponse = await unavailable.app.inject({ method: 'GET', url: '/api/organizations/current' })

      assert.equal(forbiddenResponse.statusCode, 200)
      assert.equal(forbiddenResponse.json().data.administration.status, 'forbidden')
      assert.equal(unavailableResponse.statusCode, 503)
      assert.equal(unavailableResponse.json().error.code, 'UOA_PEOPLE_UNAVAILABLE')
      assert.equal(unavailableResponse.json().data, undefined)
    } finally {
      await forbidden.app.close()
      await unavailable.app.close()
    }
  })
})

test('a PATCH that changes no name still checks UOA administration but does not relay a rename', async () => {
  await withUoaEnv(async () => {
    const { app, calls, updates } = await makeApp({ externalOrgId })
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/organizations/current',
      payload: { stripImageMetadata: false },
    })

    assert.equal(response.statusCode, 200)
    assert.ok(calls.length >= 2)
    assert.ok(calls.every(call => new URL(call.url).pathname === '/org/me'))
    assert.deepEqual(updates, [{ stripImageMetadata: false }])
  })
})
