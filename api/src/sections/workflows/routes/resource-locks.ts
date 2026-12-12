import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import {
  createApiResponse,
  parseRequest,
  sendApiError,
  sendCreated,
} from '../../../platform/http.js'
import { AcquireResourceLockBodySchema, ResourceLockRecordSchema } from '../contracts/resource-locks.js'
import type { WorkflowsSectionDeps } from '../deps.js'
import {
  acquireResourceLock,
  listResourceLocks,
  releaseResourceLock,
} from '../services/resource-locks.js'

export type ResourceLockRoutesDeps = Pick<
  WorkflowsSectionDeps,
  'prisma' | 'requireActorContext' | 'requireOwner'
>

const LockIdParamsSchema = z.object({ lockId: NonEmptyStringSchema })
const ListResourceLocksQuerySchema = z.object({
  agentId: z.string().optional(),
})

// Release names the holder. `AcquireResourceLockBodySchema` already carries an
// `agentId`, so this is the same fact, restated by the caller giving it back.
const ReleaseResourceLockBodySchema = z.object({
  agentId: z.string().uuid(),
}).strict()

export const registerResourceLockRoutes = (
  app: FastifyInstance,
  deps: ResourceLockRoutesDeps,
): void => {
  const { prisma, requireActorContext, requireOwner } = deps

  app.get('/resource-locks', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest({ query: ListResourceLocksQuerySchema }, request, reply)
    if (!parsed) {
      return reply
    }
    const locks = await listResourceLocks(prisma, actorContext.tenant.organizationId, parsed.query)
    return createApiResponse(ResourceLockRecordSchema.array().parse(locks))
  })

  app.post('/resource-locks/acquire', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest({ body: AcquireResourceLockBodySchema }, request, reply)
    if (!parsed) {
      return reply
    }

    const lock = await acquireResourceLock(prisma, actorContext.tenant.organizationId, parsed.body)
    if (!lock) {
      sendApiError(reply, 409, 'RESOURCE_LOCK_CONFLICT', 'Resource is already locked')
      return reply
    }

    return sendCreated(reply, ResourceLockRecordSchema.parse(lock))
  })

  app.post('/resource-locks/:lockId/release', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    // The holder is named, not inferred. A lock belongs to the agent that
    // acquired it; the organisation alone is not an entitlement to drop it.
    const parsed = parseRequest(
      { params: LockIdParamsSchema, body: ReleaseResourceLockBodySchema },
      request,
      reply,
    )
    if (!parsed) {
      return reply
    }

    const lock = await releaseResourceLock(prisma, actorContext.tenant.organizationId, {
      agentId: parsed.body.agentId,
      lockId: parsed.params.lockId,
    })
    if (!lock) {
      sendApiError(reply, 404, 'RESOURCE_LOCK_NOT_FOUND', 'Resource lock not found')
      return reply
    }

    return createApiResponse(ResourceLockRecordSchema.parse(lock))
  })
}
