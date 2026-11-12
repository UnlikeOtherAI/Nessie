import { authorizeExecutorDaemonControlCall, deliverExecutorIMessages } from '@nessie/executor-manage'
import {
  EXECUTOR_DAEMON_IMESSAGE_PATH,
  EXECUTOR_DAEMON_IMESSAGE_SENT_PATH,
  ExecutorDaemonIMessageRequestSchema,
  ExecutorDaemonIMessageResponseSchema,
  ExecutorDaemonIMessageSentRequestSchema,
  ExecutorDaemonIMessageSentResponseSchema,
  parseOrganizationId,
  parseUserId,
} from '@nessie/schemas'
import { PersonalIMessageInboxUnavailable, settleIMessageOutboxInTransaction } from '@nessie/team-admin'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { storeIMessagesByMode, type StoredIMessage } from '../services/imessage-delivery.js'
import { publishMessageNew } from '../services/message-delivery.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

/**
 * The Mac's two signed exchanges for iMessage (docs/standards/imessage.md):
 * the messages it received or the owner wrote, and what became of the Clients
 * replies it was handed. Each is admitted exactly as a command poll is.
 */
export const registerExecutorIMessageDaemonRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma } = deps

  /** After commit, to the owner alone: a PA home message, or a content-free Clients change. */
  const announce = async (log: FastifyBaseLogger, organizationId: string, saved: readonly StoredIMessage[]) => {
    for (const entry of saved.filter((item) => item.created)) {
      const published = entry.kind === 'assistant'
        ? publishMessageNew(deps, {
          channel: { id: entry.channelId, organizationId, systemChannelType: 'personal_assistant', visibility: 'private' },
          message: { id: entry.messageId, content: entry.content, role: 'user', agentId: null, userId: null },
          threadId: entry.threadId,
        })
        : deps.realtimeHub.publishWs([{ kind: 'user', organizationId: parseOrganizationId(organizationId),
          userId: parseUserId(entry.ownerUserId) }], {
          event: 'comms.updated', data: { endpointId: entry.endpointId, conversationId: entry.conversationId },
        })
      await Promise.resolve(published).catch((error: unknown) => {
        log.warn({ err: error }, 'An iMessage arrival was not announced')
      })
    }
  }

  app.post(EXECUTOR_DAEMON_IMESSAGE_PATH, { config: { public: true } }, async (request, reply) => {
    const body = parseInput(ExecutorDaemonIMessageRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      const answer = await deliverExecutorIMessages(prisma, body, storeIMessagesByMode)
      await announce(request.log, answer.organizationId, answer.saved)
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

  app.post(EXECUTOR_DAEMON_IMESSAGE_SENT_PATH, { config: { public: true } }, async (request, reply) => {
    const body = parseInput(ExecutorDaemonIMessageSentRequestSchema, request.body, reply)
    if (!body) return reply
    const { signature, ...payload } = body
    try {
      const answer = await authorizeExecutorDaemonControlCall(prisma, {
        connectionEpoch: body.connectionEpoch, executorId: body.executorId, observedAt: body.observedAt,
        payload, signature, type: 'imessage_sent',
      }, async (tx) => {
        const row = await tx.executorIMessage.findUnique({ where: { executorId: body.executorId },
          select: { commsEndpointId: true, organizationId: true, ownerUserId: true } })
        if (!row?.commsEndpointId) return { settled: [], row: null }
        return { settled: await settleIMessageOutboxInTransaction(tx, row.commsEndpointId, body.results), row }
      })
      if (answer.row?.commsEndpointId && answer.settled.length > 0) {
        await deps.realtimeHub.publishWs([{ kind: 'user', organizationId: parseOrganizationId(answer.row.organizationId),
          userId: parseUserId(answer.row.ownerUserId) }], {
          event: 'comms.updated', data: { endpointId: answer.row.commsEndpointId },
        }).catch((error: unknown) => request.log.warn({ err: error }, 'An iMessage reply outcome was not announced'))
      }
      return createApiResponse(ExecutorDaemonIMessageSentResponseSchema.parse({ settled: answer.settled }))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
}
