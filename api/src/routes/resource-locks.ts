import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf, teamViewerOf } from '@nessie/db'

import { AcquireResourceLockBodySchema, ResourceLockRecordSchema } from '../contracts/execution.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  acquireResourceLock,
  listResourceLocks,
  releaseResourceLock,
} from '../services/resource-locks.js'
import type { RouteDeps } from './types.js'

// Release names the holder. `AcquireResourceLockBodySchema` already carries an
// `agentId`, so this is the same fact, restated by the caller giving it back.
const ReleaseResourceLockBodySchema = z.object({
  agentId: z.string().uuid(),
}).strict()

export const registerResourceLockRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps

  app.get('/api/v1/workflows/resource-locks', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const query = scalarQuery.parse(request.query)
    const locks = await listResourceLocks(prisma, actorContext.tenant.organizationId, {
      ...query, teamId: selectedTeamIdOf(actorContext.tenant),
    })
    return createApiResponse(ResourceLockRecordSchema.array().parse(locks))
  })

  app.post('/api/v1/workflows/resource-locks/acquire', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const body = parseInput(AcquireResourceLockBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const lock = await acquireResourceLock(prisma, actorContext.tenant.organizationId, {
      ...body, teamId: selectedTeamIdOf(actorContext.tenant), viewer: teamViewerOf(actorContext),
    })
    if (lock === 'reference_not_found') {
      return sendApiError(reply, 404, 'RESOURCE_LOCK_REFERENCE_NOT_FOUND', 'Lock reference not found')
    }
    if (lock === 'agent_not_found') {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }
    if (!lock) {
      sendApiError(reply, 409, 'RESOURCE_LOCK_CONFLICT', 'Resource is already locked')
      return reply
    }

    return reply.code(201).send(createApiResponse(ResourceLockRecordSchema.parse(lock)))
  })

  app.post('/api/v1/workflows/resource-locks/:lockId/release', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const { lockId } = routeParams(request.params, 'lockId')
    // The holder is named, not inferred. A lock belongs to the agent that
    // acquired it; the organisation alone is not an entitlement to drop it.
    const body = parseInput(ReleaseResourceLockBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const lock = await releaseResourceLock(prisma, actorContext.tenant.organizationId, {
      agentId: body.agentId,
      lockId,
      teamId: selectedTeamIdOf(actorContext.tenant),
    })
    if (!lock) {
      sendApiError(reply, 404, 'RESOURCE_LOCK_NOT_FOUND', 'Resource lock not found')
      return reply
    }

    return createApiResponse(ResourceLockRecordSchema.parse(lock))
  })
}
