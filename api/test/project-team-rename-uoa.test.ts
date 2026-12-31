import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PinnedFetch } from '@nessie/runtime'

import { withUoaEnv, actorContextFor as originalActor, originalTransport } from './uoa-organization-members-fixture.js'
import { registerProjectRoutes } from '../src/routes/projects.js'
import { registerTeamRoutes } from '../src/routes/teams.js'

/**
 * Even the team's original project is Nessie-owned. Its name is independent
 * of the UOA team name, and changing either must leave the other untouched.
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
  canModify?: boolean
  missingProject?: boolean
}) => {
  const bound = options.bound ?? true
  const calls: UpstreamCall[] = []
  const teamUpdates: Array<Record<string, unknown>> = []
  const projectUpdates: Array<Record<string, unknown>> = []
  let projectName = 'UnlikeOtherAI'

  const prisma = {
    attachment: { findUnique: async () => null },
    guestSetup: { count: async () => 0 },
    resourceShare: { findMany: async () => [] },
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
      findFirst: async () => options.missingProject ? null : ({ id: projectId, name: projectName,
        teams: bound ? [{ id: teamId }] : [],
      }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        projectUpdates.push(data)
        if (typeof data.name === 'string') projectName = data.name
        return { id: projectId, name: projectName, organizationId,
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
  const deps = {
    config: { mode: 'local' },
    prisma,
    realtimeHub: { publishWs: async () => ({}) },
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

    requireProjectModifier: async (_actor: unknown, _id: string, reply: import('fastify').FastifyReply) => {
      if (options.canModify !== false) return true
      reply.code(404).send({ error: { code: 'PROJECT_NOT_FOUND' } })
      return false
    },
    requireOrgAdmin: (_actor: unknown, reply: import('fastify').FastifyReply) => {
      if (options.admin !== false) return true
      reply.code(403).send({ error: { code: 'FORBIDDEN' } })
      return false
    },
    resolveMembershipRole: () => 'member',
    MEMBERSHIP_ROLES: ['owner', 'admin', 'member'],
  } as unknown as Parameters<typeof registerProjectRoutes>[1]
  registerProjectRoutes(app, deps)
  registerTeamRoutes(
    app,
    deps,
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
  return { app, calls, projectUpdates, teamUpdates, projectName: () => projectName }
}

const rename = (app: ReturnType<typeof makeApp>['app'], payload = { name: 'Nessie' }) =>
  app.inject({ method: 'PATCH', url: `/api/v1/tasks/projects/${projectId}`, payload })

test('renaming the original project leaves the UOA team name untouched', async () => {
  await withUoaEnv(async () => {
    const { app, calls, projectUpdates, teamUpdates } = makeApp({
      respond: () => json({ name: 'Design Guild' }),
    })
    try {
      const response = await rename(app)
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(calls, [])
      assert.deepEqual(projectUpdates, [{ name: 'Nessie' }])
      assert.deepEqual(teamUpdates, [])
      assert.equal(response.json().data.name, 'Nessie')
    } finally { await app.close() }
  })
})

for (const status of [403, 503]) {
  test(`project rename does not depend on an upstream that would return ${status}`, async () => {
    await withUoaEnv(async () => {
      const { app, calls, projectUpdates } = makeApp({ respond: () => json({}, status) })
      try {
        const response = await rename(app)
        assert.equal(response.statusCode, 200, response.body)
        assert.deepEqual(calls, [])
        assert.deepEqual(projectUpdates, [{ name: 'Nessie' }])
      } finally { await app.close() }
    })
  })
}

for (const options of [{ withoutUoaIdentity: true }, { admin: false }]) {
  test(`project permission does not require team rename authority: ${JSON.stringify(options)}`, async () => {
    await withUoaEnv(async () => {
      const { app, calls, projectUpdates } = makeApp(options)
      try {
        const response = await rename(app)
        assert.equal(response.statusCode, 200, response.body)
        assert.deepEqual(calls, [])
        assert.deepEqual(projectUpdates, [{ name: 'Nessie' }])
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
      assert.deepEqual(projectUpdates, [{ name: 'Nessie' }])
    } finally { await app.close() }
  })
})

test('unchanged names do not send an upstream mutation', async () => {
  await withUoaEnv(async () => {
    const { app, calls } = makeApp({})
    try {
      const response = await rename(app, { name: 'UnlikeOtherAI' })
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(calls, [])
    } finally { await app.close() }
  })
})

test('invalid local fields prevent the project rename', async () => {
  await withUoaEnv(async () => {
    const { app, calls, projectUpdates } = makeApp({})
    try {
      const response = await app.inject({ method: 'PATCH', url: `/api/v1/tasks/projects/${projectId}`,
        payload: { name: 'Design guild', avatarAttachmentId: '00000000-0000-4000-8000-0000000000e6' } })
      assert.equal(response.statusCode, 404, response.body)
      assert.deepEqual(calls, [])
      assert.deepEqual(projectUpdates, [])
    } finally { await app.close() }
  })
})

for (const options of [{ canModify: false }, { missingProject: true }]) {
  test(`unavailable projects refuse a rename without any writes: ${JSON.stringify(options)}`, async () => {
    await withUoaEnv(async () => {
      const { app, calls, projectUpdates, teamUpdates } = makeApp(options)
      try {
        const response = await rename(app)
        assert.equal(response.statusCode, 404, response.body)
        assert.deepEqual(calls, [])
        assert.deepEqual(projectUpdates, [])
        assert.deepEqual(teamUpdates, [])
      } finally { await app.close() }
    })
  })
}

test('restoring the team name after a project rename preserves the project name', async () => {
  await withUoaEnv(async () => {
    const { app, calls, projectUpdates, teamUpdates, projectName } = makeApp({
      respond: () => json({ id: externalTeamId, name: 'UnlikeOtherAI' }),
    })
    try {
      assert.equal((await rename(app)).statusCode, 200)
      const response = await app.inject({ method: 'PATCH', url: `/api/v1/identity/teams/${teamId}`,
        payload: { name: 'UnlikeOtherAI' } })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().data.name, 'UnlikeOtherAI')
      assert.equal(calls.length, 1)
      assert.equal(calls[0]?.method, 'PUT')
      assert.match(calls[0]?.url ?? '', /\/org\/organisations\/org_acme\/teams\/team_design\?/)
      assert.deepEqual(JSON.parse(calls[0]?.body ?? '{}'), { name: 'UnlikeOtherAI' })
      assert.ok(calls[0]?.subjectAssertion)
      assert.deepEqual(teamUpdates, [])
      assert.deepEqual(projectUpdates, [{ name: 'Nessie' }])
      assert.equal(projectName(), 'Nessie')
    } finally { await app.close() }
  })
})
