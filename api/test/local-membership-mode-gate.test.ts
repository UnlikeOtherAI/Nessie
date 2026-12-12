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
 *   - `PATCH /api/v1/identity/users/:userId`                  (org role)
 *   - `POST  /api/v1/identity/users/:userId/deactivate`       (membership kill-switch)
 *   - `POST  /api/v1/identity/users/:userId/reactivate`
 *   - `POST  /api/v1/identity/teams/:teamId/members`
 *
 * Project membership is **not** in that list: a project is a Nessie construct
 * UOA has never heard of, so `POST`/`DELETE /api/v1/tasks/projects/:projectId/members`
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

// --- @nessie/db stub: the route module graph imports it transitively --------
// `api/src/services/rate-limit.ts` takes the `rate_limit_buckets` statement from
// @nessie/db (`rate-limit-window.ts`), shared with the worker's outbound UOA
// pacer, so the stub must carry those exports. They are re-exported from the
// real module by file URL rather than faked: a data: URL module cannot resolve
// a bare specifier, and resolving '@nessie/db' from inside the stub would
// re-enter this loader.
const dbRateLimitUrl = new URL(
  '../../packages/db/src/rate-limit-window.ts',
  import.meta.url,
).href
// The standing machine access digest (`@nessie/executor-manage`) hashes with
// the audit chain's canonical JSON, so the stub carries that one real export too.
const dbAuditChainUrl = new URL(
  '../../packages/db/src/audit-chain.ts',
  import.meta.url,
).href
const dbStub = [
  `export { lockThreadRunSlot } from ${JSON.stringify(
    new URL('../../packages/db/src/thread-serialization.ts', import.meta.url).href,
  )}`,
  `export { stableStringify } from ${JSON.stringify(dbAuditChainUrl)}`,
  'export {',
  '  clearRateLimitWindows,',
  '  countRateLimitHit,',
  '  pruneRateLimitWindows,',
  '  rateLimitKeyHash,',
  '  rateLimitWindowStart,',
  '  summarizeRateLimitWindows,',
  '  takeRateLimitSlot,',
  `} from ${JSON.stringify(dbRateLimitUrl)}`,
  'export const disconnectPrismaClient = async () => {}',
  'export const getPrismaClient = () => {',
  '  throw new Error("@nessie/db is stubbed in local-membership-mode-gate.test.ts")',
  '}',
  'export const writeAuditEntry = async () => {}',
  'export const enqueueQueueJob = async () => {}',
  'export const buildVisibleAgentWhere = () => {',
  '  throw new Error("agent visibility is not used by local-membership-mode-gate.test.ts")',
  '}',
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
const { registerProjectRoutes } = await import('../src/sections/tasks/routes/projects.js')
const { registerTeamRoutes } = await import('../src/sections/identity/routes/teams.js')
const { registerUserRoutes } = await import('../src/sections/identity/routes/users.js')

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
    requireOwner: () => true,
    // The project member routes take `requireProjectModifier` before the
    // membership-mode gate; open here so the gate is what is measured.
    requireProjectModifier: async () => true,
    resolveMembershipRole: (role?: string) =>
      (['owner', 'admin', 'member', 'viewer'].includes(role ?? '') ? role : null),
  } as never
  await app.register(async (scoped) => {
    registerUserRoutes(scoped, deps)
    registerTeamRoutes(scoped, deps)
  }, { prefix: '/api/v1/identity' })
  await app.register(
    async (scopedApp) => {
      registerProjectRoutes(scopedApp, deps)
    },
    { prefix: '/api/v1/tasks' },
  )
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
// role (INVALID_ROLE), a missing userId (USER_ID_REQUIRED), or a lookup that
// finds nothing in the spy (MEMBER_NOT_FOUND / NOT_FOUND). Reaching any of
// those proves the gate is open and that the handler really is behind it.
const CALLS: Call[] = [
  {
    body: { role: 'not-a-role' },
    localCode: 'INVALID_ROLE',
    localStatus: 400,
    method: 'PATCH',
    name: 'PATCH /api/v1/identity/users/:userId',
    url: '/api/v1/identity/users/user-2',
  },
  {
    localCode: 'MEMBER_NOT_FOUND',
    localStatus: 404,
    method: 'POST',
    name: 'POST /api/v1/identity/users/:userId/deactivate',
    url: '/api/v1/identity/users/user-2/deactivate',
  },
  {
    localCode: 'MEMBER_NOT_FOUND',
    localStatus: 404,
    method: 'POST',
    name: 'POST /api/v1/identity/users/:userId/reactivate',
    url: '/api/v1/identity/users/user-2/reactivate',
  },
  {
    body: {},
    localCode: 'USER_ID_REQUIRED',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/v1/identity/teams/:teamId/members',
    url: '/api/v1/identity/teams/team-1/members',
  },
]

// Project membership is Nessie-owned, so these reach their handler whatever the
// tenant's binding: a missing userId (USER_ID_REQUIRED) or a project the spy
// does not hold (NOT_FOUND).
const PROJECT_CALLS: Call[] = [
  {
    body: {},
    localCode: 'USER_ID_REQUIRED',
    localStatus: 400,
    method: 'POST',
    name: 'POST /api/v1/tasks/projects/:projectId/members',
    url: '/api/v1/tasks/projects/project-1/members',
  },
  {
    localCode: 'NOT_FOUND',
    localStatus: 404,
    method: 'DELETE',
    name: 'DELETE /api/v1/tasks/projects/:projectId/members/:userId',
    url: '/api/v1/tasks/projects/project-1/members/user-2',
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
