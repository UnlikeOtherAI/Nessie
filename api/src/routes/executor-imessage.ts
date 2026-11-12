import {
  executorAssignedAgentIds,
  readExecutorIMessage,
  setExecutorIMessage,
} from '@nessie/executor-manage'
import {
  ExecutorIMessageStatusSchema,
  ExecutorIMessageSwitchRequestSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { ensureIMessageClientsChannelInTransaction } from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { applyExecutorAgentAccessChange } from './executor-agent-access-change.js'
import { sendExecutorError } from './executor-route-errors.js'
import { notifyExecutorStatus } from './executor-status-events.js'
import type { RouteDeps } from './types.js'

const ParamsSchema = z.object({ executorId: z.string().uuid() }).strict()

/**
 * iMessage on a Mac (docs/standards/imessage.md): the owner's switch, address
 * and where messages go, on the computer's Overview. The Mac's own exchanges
 * are in `executor-imessage-daemon-routes.ts`. `@nessie/executor-manage`
 * decides who may do what; the owner-only Clients channel belongs to
 * `@nessie/team-admin`.
 */
export const registerExecutorIMessageRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  const personOf = (request: FastifyRequest, reply: FastifyReply): AuthorizedActionContext | null => {
    const actor = requireActorContext(request, reply)
    return actor && requireUserActor(actor, reply) ? actor : null
  }

  const executorIdOf = (request: FastifyRequest, reply: FastifyReply): string | null => {
    const parsed = ParamsSchema.safeParse(request.params)
    if (parsed.success) return parsed.data.executorId
    sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Computer not found.')
    return null
  }

  app.get('/api/executors/:executorId/imessage', async (request, reply) => {
    const actor = personOf(request, reply)
    const executorId = actor && executorIdOf(request, reply)
    if (!actor || !executorId) return reply
    try {
      const status = await readExecutorIMessage(prisma, actor, executorId)
      return createApiResponse(ExecutorIMessageStatusSchema.parse(status))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })

  app.put('/api/executors/:executorId/imessage', async (request, reply) => {
    const actor = personOf(request, reply)
    const executorId = actor && executorIdOf(request, reply)
    if (!actor || !executorId) return reply
    const body = parseInput(ExecutorIMessageSwitchRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      const changed = await setExecutorIMessage(prisma, actor, { executorId, ...body },
        ensureIMessageClientsChannelInTransaction)
      if (changed.turnedOn) {
        // Access to a computer is everything on it: the agents already assigned
        // here take the new operation through the Agents tab's own writer.
        for (const agentId of await executorAssignedAgentIds(prisma, executorId)) {
          await applyExecutorAgentAccessChange(deps, request.log, actor, { agentId, executorId, state: 'allowed' })
            .catch((error: unknown) => {
              request.log.warn({ err: error, executorId, agentId }, 'iMessage was not extended to an assigned agent')
            })
        }
      }
      await notifyExecutorStatus(deps, request.log, executorId, actor.tenant.organizationId)
      return createApiResponse(ExecutorIMessageStatusSchema.parse(changed.status))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
}
