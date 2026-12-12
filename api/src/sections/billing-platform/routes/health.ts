import type { FastifyInstance } from 'fastify'

import { createApiResponse } from '../../../platform/http.js'
import { OpsHealthResponseSchema } from '../contracts/ops-budget.js'
import type { BillingPlatformSectionDeps } from '../deps.js'
import { getOpsHealth } from '../services/ops-health.js'

/**
 * Operational health report (`GET /api/v1/billing-platform/ops/health`).
 *
 * Root liveness and readiness probes (`/api/v1/health` and
 * `/api/v1/health/ready`) are mounted automatically on every server shell by
 * `createApiServerShell` (`api/src/platform/server-shell.ts`) so both the
 * modular monolith and any standalone split section server answer probes
 * identically.
 */
export const registerHealthRoutes = (
  app: FastifyInstance,
  deps: Pick<
    BillingPlatformSectionDeps,
    'config' | 'prisma' | 'rateLimiter' | 'requireActorContext' | 'requireSuperAdmin'
  >,
): void => {
  const {
    config,
    prisma,
    rateLimiter,
    requireActorContext,
    requireSuperAdmin,
  } = deps

  // Instance administration, not organisation administration: worker
  // heartbeats, queue counts, dead jobs, and the live rate-limit windows are
  // deployment-wide and have no tenant column (`services/ops-health.ts`). Under
  // the old flattened single-organisation model "owner of the shared org" was
  // the only thing resembling an instance administrator; with one Organization
  // per UOA organisation an org owner is just one tenant's administrator, so
  // this is `User.superAdmin` — the named instance-wide role.
  app.get('/ops/health', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireSuperAdmin(actorContext, reply))) return reply

    const health = await getOpsHealth(
      prisma,
      actorContext.tenant.organizationId,
      rateLimiter,
      config,
    )
    return createApiResponse(OpsHealthResponseSchema.parse(health))
  })
}
