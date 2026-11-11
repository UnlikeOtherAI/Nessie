import {
  deliverExecutorIMessages,
  executorAssignedAgentIds,
  readExecutorIMessage,
  setExecutorIMessage,
} from '@nessie/executor-manage'
import {
  ExecutorDaemonIMessageRequestSchema,
  ExecutorDaemonIMessageResponseSchema,
  ExecutorIMessageStatusSchema,
  ExecutorIMessageSwitchRequestSchema,
  EXECUTOR_DAEMON_IMESSAGE_PATH,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { PersonalIMessageInboxUnavailable, storePersonalIMessagesInTransaction } from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { publishMessageNew } from '../services/message-delivery.js'
import { applyExecutorAgentAccessChange } from './executor-agent-access-change.js'
import { sendExecutorError } from './executor-route-errors.js'
import { notifyExecutorStatus } from './executor-status-events.js'
import type { RouteDeps } from './types.js'

const ParamsSchema = z.object({ executorId: z.string().uuid() }).strict()

/**
 * iMessage on a Mac (docs/standards/imessage.md): the owner's switch on the
 * computer's Overview, and the Mac's signed hand-over of the messages it
 * received. `@nessie/executor-manage` decides who may do what; the owner's
 * home and its messages belong to `@nessie/team-admin`.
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
      const changed = await setExecutorIMessage(prisma, actor, { executorId, enabled: body.enabled })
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

  app.post(EXECUTOR_DAEMON_IMESSAGE_PATH, { config: { public: true } }, async (request, reply) => {
    const body = parseInput(ExecutorDaemonIMessageRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      const answer = await deliverExecutorIMessages(prisma, body, storePersonalIMessagesInTransaction)
      // The row is the record; a lost announcement costs the owner a refresh.
      for (const message of answer.saved.filter((entry) => entry.created)) {
        await publishMessageNew(deps, {
          channel: { id: message.channelId, organizationId: answer.organizationId,
            systemChannelType: 'personal_assistant', visibility: 'private' },
          message: { id: message.messageId, content: message.content, role: 'user', agentId: null, userId: null },
          threadId: message.threadId,
        }).catch((error: unknown) => {
          request.log.warn({ err: error, executorId: body.executorId }, 'An iMessage arrival was not announced')
        })
      }
      return createApiResponse(ExecutorDaemonIMessageResponseSchema.parse({
        stored: answer.stored, switch: answer.switch,
      }))
    } catch (error) {
      if (error instanceof PersonalIMessageInboxUnavailable) {
        // The Mac keeps its cursor and tries again; nothing is lost.
        return sendApiError(reply, 503, error.code, error.message)
      }
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
}
