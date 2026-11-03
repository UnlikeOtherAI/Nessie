import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PinnedFetch } from '@nessie/runtime'

import { withUoaEnv, actorContextFor as originalActor, originalTransport } from './uoa-organization-members-fixture.js'
import { registerProjectRoutes } from '../src/routes/projects.js'

/**
 * The legacy project settings doorway must reach the same UOA rename.
 * Renaming a UOA-bound team is a write to UnlikeOtherAI, not to the local
 * mirror. This route used to answer `409 TEAM_NAME_OWNED_BY_IDP` and send
 * people to UOA's own admin, which left the product they were standing in
 * unable to rename the team they were looking at.
 */

const organizationId = '00000000-0000-4000-8000-0000000000e1'
const teamId = '00000000-0000-4000-8000-0000000000e2'
const projectId = '00000000-0000-4000-8000-0000000000e4'
const userId = '00000000-0000-4000-8000-0000000000e3'
const externalOrgId = 'org_acme'
const externalTeamId = 'team_design'

type UpstreamCall = { url: string; method: string; body?: string; subjectAssertion?: string }

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const makeApp = (options: {
  bound?: boolean
  respond?: (call: UpstreamCall) => Response
  withoutUoaIdentity?: boolean
  admin?: boolean
  otherTeam?: boolean
}) => {
  const bound = options.bound ?? true
  const calls: UpstreamCall[] = []
  const teamUpdates: Array<Record<string, unknown>> = []
  const projectUpdates: Array<Record<string, unknown>> = []

  const prisma = {
    attachment: { findUnique: async () => null },
    team: {
      findFirst: async () => ({
        externalOrgId: bound ? externalOrgId : null,
        externalTeamId: bound ? externalTeamId : null,
        id: teamId,
      }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        teamUpdates.push(data)
        return { id: teamId, name: data.name }
      },
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        teamUpdates.push(data)
        return { count: 1 }
      },
    },
    project: {
      findFirst: async () => ({ id: projectId, name: 'Old name',
        teams: bound ? [{ id: options.otherTeam ? '00000000-0000-4000-8000-0000000000e5' : teamId }] : [],
      }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        projectUpdates.push(data)
        return { id: projectId, name: 'Old name', organizationId,
          avatarEmoji: null, avatarAttachmentId: null, description: null,
          visibility: 'public', createdAt: new Date(),
          members: [], channels: [], teams: [{ id: teamId }], team: { id: teamId }, ...data }
      },
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        projectUpdates.push(data)
        return { count: 1 }
      },
    },
  } as unknown as PrismaClient

  const app = Fastify({ logger: false })
  registerProjectRoutes(
    app,
    {
      config: { mode: 'local' },
      prisma,
      requireActorContext: () =>
        ({
          actionContext: {
            requestId: 'request-team-rename',
            ...(options.withoutUoaIdentity
              ? {}
              : {
                uoaIdentity: {
                  organizationId: externalOrgId,
                  ...originalActor(['admin']).actionContext.uoaIdentity,
                },
              }),
          },
          actor: { actorId: userId, actorType: 'user', roles: [options.admin === false ? 'member' : 'admin'] },
          tenant: { organizationId, teamId },
        }) as unknown as AuthorizedActionContext,

      requireProjectModifier: async () => true,
      requireOrgAdmin: (_actor: unknown, reply: import('fastify').FastifyReply) => {
        if (options.admin !== false) return true
        reply.code(403).send({ error: { code: 'FORBIDDEN' } })
        return false
      },
      resolveMembershipRole: () => 'member',
      MEMBERSHIP_ROLES: ['owner', 'admin', 'member'],
    } as unknown as Parameters<typeof registerProjectRoutes>[1],
    originalTransport((async (url: URL, init) => {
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
        return (options.respond ?? (() => json({ id: externalTeamId, name: 'Design guild' })))(call)
      }) as PinnedFetch),
  )
  return { app, calls, projectUpdates, teamUpdates }
}

const rename = (app: ReturnType<typeof makeApp>['app'], payload = { name: 'Design guild' }) =>
  app.inject({ method: 'PATCH', url: `/api/projects/${projectId}`, payload })

test('the General form relays the name and retains the normalized product label', async () => {
  await withUoaEnv(async () => {
    const { app, calls, projectUpdates, teamUpdates } = makeApp({
      respond: () => json({ name: 'Design Guild' }),
    })
    try {
      const response = await rename(app)
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(calls.length, 1)
      assert.equal(calls[0]?.method, 'PUT')
      assert.match(calls[0]?.url ?? '', /\/org\/organisations\/org_acme\/teams\/team_design\?/)
      assert.deepEqual(JSON.parse(calls[0]?.body ?? '{}'), { name: 'Design guild' })
      assert.ok(calls[0]?.subjectAssertion)
      assert.deepEqual(projectUpdates, [{ name: 'Design Guild' }])
      assert.deepEqual(teamUpdates, [])
      assert.equal(response.json().data.name, 'Design Guild')
    } finally { await app.close() }
  })
})

for (const [status, expected] of [[403, 403], [503, 502]]) {
  test(`upstream ${status} leaves the project untouched`, async () => {
    await withUoaEnv(async () => {
      const { app, projectUpdates } = makeApp({ respond: () => json({}, status) })
      try {
        const response = await rename(app)
        assert.equal(response.statusCode, expected, response.body)
        assert.deepEqual(projectUpdates, [])
      } finally { await app.close() }
    })
  })
}

for (const options of [{ withoutUoaIdentity: true }, { admin: false }, { otherTeam: true }]) {
  test(`unauthorized team rename is refused before mutation: ${JSON.stringify(options)}`, async () => {
    await withUoaEnv(async () => {
      const { app, calls, projectUpdates } = makeApp(options)
      try {
        const response = await rename(app)
        assert.equal(response.statusCode, options.otherTeam ? 404 : 403, response.body)
        assert.deepEqual(calls, [])
        assert.deepEqual(projectUpdates, [])
      } finally { await app.close() }
    })
  })
}

test('ordinary projects remain locally renamable by project members', async () => {
  await withUoaEnv(async () => {
    const { app, calls, projectUpdates } = makeApp({ bound: false, admin: false })
    try {
      const response = await rename(app)
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(calls, [])
      assert.deepEqual(projectUpdates, [{ name: 'Design guild' }])
    } finally { await app.close() }
  })
})

test('unchanged names do not send an upstream mutation', async () => {
  await withUoaEnv(async () => {
    const { app, calls } = makeApp({})
    try {
      const response = await rename(app, { name: 'Old name' })
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(calls, [])
    } finally { await app.close() }
  })
})

test('invalid local fields are refused before the upstream write', async () => {
  await withUoaEnv(async () => {
    const { app, calls, projectUpdates } = makeApp({})
    try {
      const response = await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}`,
        payload: { name: 'Design guild', avatarAttachmentId: '00000000-0000-4000-8000-0000000000e6' } })
      assert.equal(response.statusCode, 404, response.body)
      assert.deepEqual(calls, [])
      assert.deepEqual(projectUpdates, [])
    } finally { await app.close() }
  })
})
