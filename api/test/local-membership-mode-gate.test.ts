import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

/**
 * Organisation and team membership and roles belong to the identity provider
 * that binds the tenant being acted on. The local rows are a projection of the
 * verified session claims, so a local write would be reverted at the next login
 * or token rotation — or survive as a second authority — and the server refuses
 * it instead:
 *
 *   - `PATCH /api/users/:userId`                  (org role)
 *   - `POST  /api/users/:userId/deactivate`       (membership kill-switch)
 *   - `POST  /api/users/:userId/reactivate`
 *   - `POST  /api/teams/:teamId/members`
 *
 * Project membership is **not** in that list: a project is a Nessie construct
 * UOA has never heard of, so `POST`/`DELETE /api/projects/:projectId/members`
 * run in a bound tenant too — asserted at the bottom of this file. (The one
 * project whose rows sign-in projects, a bound team's anchor, is refused by the
 * project routes themselves; `project-equal-rights-routes.test.ts` covers it.)
 *
 * **The predicate is the acting tenant's binding, not `config.mode`**
 * (2026-09-05 API review, FO2-2): `Organization.externalOrgId`, plus
 * `Team.externalTeamId` for a team write. `mode: 'local'` with an enabled UOA
 * provider is a full UOA deployment, and a `selfHosted` install with no
 * provider is the unbound tenant that keeps local control — the mode says
 * neither. Every mode is exercised for every call below to prove `mode` plays
 * no part in the answer; `requireUnboundMembershipManagement` never inspects
 * it.
 *
 * Each gate is also asserted *open* for an unbound tenant (the request reaches
 * the next step of the real handler), which is where the last-owner invariant
 * still applies.
 */

// Use the real package export surface by file URL so transitive consumers do
// not require another hand-maintained list of named exports. Prisma connects
// lazily; the explicit overrides below isolate database and queue effects.
// Rate-limit SQL and scope predicates remain the canonical implementations.
const dbStub = [
  `export * from ${JSON.stringify(new URL('../../packages/db/src/index.ts', import.meta.url).href)}`,
  'export const disconnectPrismaClient = async () => {}',
  'export const getPrismaClient = () => {',
  '  throw new Error("@nessie/db is stubbed in local-membership-mode-gate.test.ts")',
  '}',
  'export const writeAuditEntry = async () => {}',
  'export const enqueueQueueJob = async () => {}',
  'export const enqueueRunExecution = async () => { throw new Error("Unexpected run dispatch in route gate test") }',
  'export const buildVisibleAgentWhere = () => {',
  '  throw new Error("agent visibility is not used by local-membership-mode-gate.test.ts")',
  '}',
  'export const agentInSelectedTeamWhere = () => ({})',
  'export const agentWorkingInTeamWhere = () => ({})',
  'export const buildAgentVisibilityWhere = () => {',
  '  throw new Error("agent visibility is not used by local-membership-mode-gate.test.ts")',
  '}',
  'export const visibleKnowledgeSpaceWhere = () => {',
  '  throw new Error("knowledge-space visibility is not used by local-membership-mode-gate.test.ts")',
  '}',
  'export const listVisibleAgentIdsForUser = async () => {',
  '  throw new Error("agent visibility is not used by local-membership-mode-gate.test.ts")',
  '}',
  'export const writeAuditEntryInTransaction = async () => {}',
  'export const claimTaskEmbeddingInTransaction = async () => {}',
  'export const withSweepLock = async (_db, _name, fn) => ({ ran: true, result: await fn() })',
].join('\n')
const dbStubUrl = `data:text/javascript,${encodeURIComponent(dbStub)}`
const dbLoader = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@nessie/db') {
    return { shortCircuit: true, url: ${JSON.stringify(dbStubUrl)} }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(dbLoader)}`, import.meta.url)

const { default: Fastify } = await import('fastify')
const { registerProjectRoutes } = await import('../src/routes/projects.js')
const { registerTeamRoutes } = await import('../src/routes/teams.js')
const { registerUserRoutes } = await import('../src/routes/users.js')

type Mode = 'local' | 'selfHosted' | 'hosted'

const NON_LOCAL_MODES: Mode[] = ['hosted', 'selfHosted']

const actorContext = {
  actor: { actorType: 'user', actorId: 'user-1', roles: ['owner'] },
  tenant: { organizationId: 'org-1', projectId: 'project-1', teamId: 'team-1' },
  actionContext: { requestId: 'req-membership-gate' },
}

type Binding = { externalOrgId: string | null; externalTeamId: string | null }

/**
 * Answers the binding lookups the gate makes, and records whether a gated
 * handler got past them to its own work.
 */
class PrismaSpy {
  /** Reads beyond the binding lookups the gate itself performs. */
  handlerReads = 0

  constructor(private readonly binding: Binding) {}

  private readonly count = async () => {
    this.handlerReads += 1
    return 0
  }

  private readonly findNothing = async () => {
    this.handlerReads += 1
    return null
  }

  readonly client = {
    organization: {
      findUnique: async () => ({ externalOrgId: this.binding.externalOrgId }),
    },
    organizationMember: { count: this.count, findUnique: this.findNothing },
    project: { findUnique: this.findNothing, findFirst: this.findNothing },
    projectMember: {
      create: this.findNothing,
      deleteMany: async () => {
        this.handlerReads += 1
        return { count: 0 }
      },
    },
    team: {
      findFirst: async () => ({ externalTeamId: this.binding.externalTeamId }),
      findUnique: this.findNothing,
    },
    teamMember: { create: this.findNothing },
  }
}

const buildApp = async (mode: Mode, prismaSpy: PrismaSpy) => {
  const app = Fastify({ logger: false })
  const deps = {
    MEMBERSHIP_ROLES: ['owner', 'admin', 'member', 'viewer'],
    config: { mode },
    isProjectAccessibleToActor: () => true,
    listAccessibleProjectIds: async () => [],
    prisma: prismaSpy.client,
    requireActorContext: () => actorContext,

    requireOrgAdmin: () => true,
    // The project member routes take `requireProjectModifier` before the
    // membership-mode gate; open here so the gate is what is measured.
    requireProjectModifier: async () => true,
    resolveMembershipRole: (role?: string) =>
      (['owner', 'admin', 'member', 'viewer'].includes(role ?? '') ? role : null),
  } as never
  registerUserRoutes(app, deps)
  registerTeamRoutes(app, deps)
  registerProjectRoutes(app, deps)
  await app.ready()
  return app
}

type Call = {
  body?: unknown
  /** The error code the real handler answers with once the gate is open. */
  localCode: string
  localStatus: number
  method: 'PATCH' | 'POST' | 'DELETE'
  name: string
  url: string
}

// With the gate open each call lands on the handler's own next step: an unknown
// role (INVALID_ROLE), malformed request fields (VALIDATION_ERROR), or a lookup that
// finds nothing in the spy (MEMBER_NOT_FOUND / NOT_FOUND). Reaching any of
// those proves the gate is open and that the handler really is behind it.
const CALLS: Call[] = [
  {
    body: { role: 'not-a-role' },
    localCode: 'INVALID_ROLE',
    localStatus: 400,
    method: 'PATCH',
    name: 'PATCH /api/users/:userId',
    url: '/api/users/user-2',
  },
  {
    localCode: 'MEMBER_NOT_FOUND',
    localStatus: 404,
    method: 'POST',
    name: 'POST /api/users/:userId/deactivate',
    url: '/api/users/user-2/deactivate',
  },
  {
    localCode: 'MEMBER_NOT_FOUND',
    localStatus: 404,
    method: 'POST',
    name: 'POST /api/users/:userId/reactivate',
    url: '/api/users/user-2/reactivate',
  },
  {
    body: {},
    localCode: 'VALIDATION_ERROR',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/teams/:teamId/members',
    url: '/api/teams/00000000-0000-4000-8000-000000000001/members',
  },
  {
    body: { userId: 123 },
    localCode: 'VALIDATION_ERROR',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/teams/:teamId/members rejects non-string userId',
    url: '/api/teams/00000000-0000-4000-8000-000000000001/members',
  },
  {
    body: { role: 123, userId: '00000000-0000-4000-8000-000000000001' },
    localCode: 'VALIDATION_ERROR',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/teams/:teamId/members rejects non-string role',
    url: '/api/teams/00000000-0000-4000-8000-000000000001/members',
  },
  {
    body: { userId: 'not-a-uuid' },
    localCode: 'VALIDATION_ERROR',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/teams/:teamId/members rejects malformed userId',
    url: '/api/teams/00000000-0000-4000-8000-000000000001/members',
  },
  {
    body: { role: 'not-a-role', userId: '00000000-0000-4000-8000-000000000001' },
    localCode: 'INVALID_ROLE',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/teams/:teamId/members rejects unknown role',
    url: '/api/teams/00000000-0000-4000-8000-000000000001/members',
  },
  {
  },
]

// Project membership is Nessie-owned, so these reach their handler whatever the
// tenant's binding: malformed member-add input (VALIDATION_ERROR) or a project the spy
// does not hold (NOT_FOUND).
const PROJECT_CALLS: Call[] = [
  {
    body: {},
    localCode: 'VALIDATION_ERROR',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/projects/:projectId/members',
    url: '/api/projects/00000000-0000-4000-8000-000000000002/members',
  },
  {
    body: { role: 'not-a-role', userId: '00000000-0000-4000-8000-000000000001' },
    localCode: 'INVALID_ROLE',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/projects/:projectId/members rejects unknown role',
    url: '/api/projects/00000000-0000-4000-8000-000000000002/members',
  },
  {
    body: { userId: 123 },
    localCode: 'VALIDATION_ERROR',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/projects/:projectId/members rejects non-string userId',
    url: '/api/projects/00000000-0000-4000-8000-000000000002/members',
  },
  {
    body: { userId: 'not-a-uuid' },
    localCode: 'VALIDATION_ERROR',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/projects/:projectId/members rejects malformed userId',
    url: '/api/projects/00000000-0000-4000-8000-000000000002/members',
  },
  {
    body: { role: 123, userId: '00000000-0000-4000-8000-000000000001' },
    localCode: 'VALIDATION_ERROR',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/projects/:projectId/members rejects non-string role',
    url: '/api/projects/00000000-0000-4000-8000-000000000002/members',
  },
  {
    localCode: 'NOT_FOUND',
    localStatus: 404,
    method: 'DELETE',
    name: 'DELETE /api/projects/:projectId/members/:userId',
    url: '/api/projects/00000000-0000-4000-8000-000000000002/members/00000000-0000-4000-8000-000000000003',
  },
]

const UNBOUND: Binding = { externalOrgId: null, externalTeamId: null }
const BOUND: Binding = { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' }

const send = (
  app: Awaited<ReturnType<typeof buildApp>>,
  call: Call,
) =>
  app.inject({
    method: call.method,
    url: call.url,
    // A bodyless call must not declare a JSON content type, or Fastify answers
    // 400 before the route runs and the gate is never reached.
    ...(call.body === undefined
      ? {}
      : {
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify(call.body),
        }),
  })

const assertRefused = (response: { statusCode: number; json: () => never }) => {
  assert.equal(response.statusCode, 403)
  const body = response.json() as unknown as { error: { code: string; message: string } }
  assert.equal(body.error.code, 'LOCAL_MEMBERSHIP_MANAGEMENT_DISABLED')
  assert.match(body.error.message, /identity provider/i)
}

for (const call of CALLS) {
  test(`${call.name} is refused in a UOA-bound tenant, whatever the mode`, async () => {
    for (const mode of [...NON_LOCAL_MODES, 'local' as const]) {
      const prismaSpy = new PrismaSpy(BOUND)
      const app = await buildApp(mode, prismaSpy)

      assertRefused(await send(app, call) as never)
      assert.equal(prismaSpy.handlerReads, 0, 'refused before the handler works')

      await app.close()
    }
  })

  test(`${call.name} still runs in an unbound tenant, whatever the mode`, async () => {
    for (const mode of [...NON_LOCAL_MODES, 'local' as const]) {
      const prismaSpy = new PrismaSpy(UNBOUND)
      const app = await buildApp(mode, prismaSpy)

      const response = await send(app, call)

      assert.equal(response.statusCode, call.localStatus)
      assert.equal(response.json().error.code, call.localCode)

      await app.close()
    }
  })
}

test('GET /api/teams validates projectId query before reading team records', async () => {
  for (const binding of [BOUND, UNBOUND]) {
    const prismaSpy = new PrismaSpy(binding)
    const app = await buildApp('hosted', prismaSpy)
    const response = await app.inject({ method: 'GET', url: '/api/teams?projectId=not-a-uuid' })
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error.code, 'VALIDATION_ERROR')
    assert.equal(prismaSpy.handlerReads, 0)
    await app.close()
  }
})

for (const call of PROJECT_CALLS) {
  test(`${call.name} is not refused by the membership gate, bound or not`, async () => {
    for (const binding of [BOUND, UNBOUND]) {
      const prismaSpy = new PrismaSpy(binding)
      const app = await buildApp('hosted', prismaSpy)

      const response = await send(app, call)

      assert.equal(response.statusCode, call.localStatus, response.body)
      assert.equal(response.json().error.code, call.localCode)
      assert.notEqual(response.json().error.code, 'LOCAL_MEMBERSHIP_MANAGEMENT_DISABLED')

      await app.close()
    }
  })
}
