import type { FastifyInstance } from 'fastify'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_AGENT_WAKE_TOPIC,
  CommsAgentWakeJobPayloadSchema,
} from '@nessie/schemas'
import { COMMS_RESPONDER_MODES, lockCommsConversation } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { loadCommsConversationAccess } from '../services/comms/access.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const ResumeInputSchema = z.object({ expectedRevision: z.number().int().positive() }).strict()

type ResumeOutcome = { revision: number } | 'changed' | 'no_responder'

/**
 * Resume auto replies (docs/plans/2026-09-28-comms/meta-channel-agents.md §6):
 * handing a conversation back to the channel's agent is a person's decision,
 * and nothing else makes it. For a person who may handle the conversation.
 */
export const registerCustomerCommsAutomationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.post('/api/comms/conversations/:id/automation/resume', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(ResumeInputSchema, request.body, reply)
    if (!params || !input) return reply
    const access = await loadCommsConversationAccess(prisma, actor, params.id)
    if (!access?.permissions.canClaim) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    }
    const endpointIds = access.conversation.streams.map((link) => link.stream.endpointId)
    // Under the locks every Clients writer takes, in one transaction: the
    // assignee (kept as the previous one), the pause, its reason and detail
    // are cleared; the revision and send fence advance; and the agent is woken
    // when a customer message is still owed an answer.
    const outcome = await prisma.$transaction(async (tx): Promise<ResumeOutcome> => {
      await lockCommsConversation(tx, params.id)
      const responders = await tx.commsEndpointAgentAccess.count({
        where: { endpointId: { in: endpointIds }, mode: { in: [...COMMS_RESPONDER_MODES] } },
      })
      if (responders === 0) return 'no_responder'
      const current = await tx.commsConversation.findFirst({
        where: { id: params.id, organizationId: actor.tenant.organizationId },
        select: { revision: true, assignedUserId: true, automationPausedAt: true },
      })
      if (!current || current.revision !== input.expectedRevision) return 'changed'
      // Nothing is paused and nobody holds it: automatic replies are already on.
      if (!current.assignedUserId && !current.automationPausedAt) return { revision: current.revision }
      await tx.commsConversation.update({
        where: { id: params.id },
        data: {
          assignedUserId: null,
          previousAssignedUserId: current.assignedUserId,
          automationPausedAt: null,
          automationPausedReason: null,
          automationPausedDetail: null,
          revision: { increment: 1 },
          sendFenceRevision: { increment: 1 },
        },
      })
      const revision = current.revision + 1
      await tx.commsActivity.create({ data: {
        organizationId: actor.tenant.organizationId,
        conversationId: params.id,
        actorUserId: actor.actor.actorId,
        kind: 'automation_resumed',
        detail: { previousAssignedUserId: current.assignedUserId },
      } })
      const owed = await tx.commsMessage.count({
        where: { conversationId: params.id, kind: 'inbound', importedAt: null, repliedAt: null, noReplyNeededAt: null },
      })
      if (owed > 0) {
        await enqueueQueueJob(tx, {
          topic: COMMS_AGENT_WAKE_TOPIC,
          payload: CommsAgentWakeJobPayloadSchema.parse({ conversationId: params.id }),
          idempotencyKey: `comms-agent-wake:${params.id}:${revision}`,
        })
      }
      return { revision }
    })
    if (outcome === 'no_responder') {
      return sendApiError(reply, 409, 'NO_RESPONDER', 'No agent answers this channel')
    }
    if (outcome === 'changed') {
      return sendApiError(reply, 409, 'CONVERSATION_CHANGED', 'The conversation changed; reload it')
    }
    return createApiResponse(outcome)
  })
}
