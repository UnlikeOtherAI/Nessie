import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import type { createModelClient } from '@nessie/runtime'
import { ApprovalGateMetadataSchema, ClientLanguageTagSchema, UiLanguageSchema } from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { getApprovalRequest } from '../services/approvals.js'
import { createMessageCardText } from '../services/message-card-text.js'
import { cardTextSource } from '../services/message-card-text-source.js'
import { mapMessageRecordWithAttachments, messageInclude } from '../services/message-read-model.js'
import { findThreadForUser } from '../services/message-read-state.js'
import { createModelTierSources } from '../services/model-tier-sources.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ threadId: z.string().uuid(), messageId: z.string().uuid() }).strict()
const Body = z.object({ locale: ClientLanguageTagSchema }).strict()

export const registerThreadCardTextRoute = (
  app: FastifyInstance, deps: RouteDeps, createClient?: typeof createModelClient,
): void => {
  const { prisma } = deps
  let explain: ReturnType<typeof createMessageCardText> | undefined
  app.post('/api/v1/messaging/threads/:threadId/messages/:messageId/card-text', { bodyLimit: 256 }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(Body, request.body, reply)
    if (!body) return reply

    const { threadId, messageId } = params
    const { organizationId } = actor.tenant
    const { uoaIdentity, uoaTeamRoles } = actor.actionContext
    const teamId = selectedTeamIdOf(actor.tenant)
    const userId = actor.actor.actorId
    const read = async () => {
      const thread = await findThreadForUser(prisma, threadId, userId,
        organizationId, teamId, uoaIdentity, uoaTeamRoles, actor)
      if (!thread) return { kind: 'thread_missing' } as const
      const message = await prisma.message.findFirst({
        where: { id: messageId, threadId: thread.id, role: { not: 'system' } },
        include: messageInclude,
      })
      if (!message) return { kind: 'message_missing' } as const
      if (message.role !== 'assistant' || message.deletedAt) return { kind: 'found', source: null } as const
      const record = await mapMessageRecordWithAttachments(prisma, message, {
        sourceActor: actor, channelId: thread.channel.id, organizationId, teamId, userId, uoaIdentity,
      })
      const approvalRef = ApprovalGateMetadataSchema.safeParse(record.metadata?.approvalGate).data
      const approvalId = z.string().uuid().safeParse(approvalRef?.approvalId).data
      const approval = approvalId ? await getApprovalRequest(prisma, approvalId, actor) : null
      return { kind: 'found', source: cardTextSource(record, approval?.status), projectId: thread.channel.projectId,
        channelId: thread.channel.id } as const
    }
    const initial = await read()
    if (initial.kind === 'thread_missing') return sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
    if (initial.kind === 'message_missing') return sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
    if (!initial.source) return createApiResponse({ text: null })
    const locale = UiLanguageSchema.safeParse(body.locale).data
      ?? UiLanguageSchema.safeParse(body.locale.split('-')[0]).data ?? 'en-GB'
    explain ??= createMessageCardText({
      prisma, config: deps.config.model, ledgerIdentity: deps.ledgerIdentity, logger: app.log,
      ...createModelTierSources(deps),
      ...(createClient ? { createClient } : {}),
    })
    let firstRead = true
    const text = await explain({
      actor, locale, messageId, teamId, threadId,
      projectId: initial.projectId, channelId: initial.channelId,
      readSource: async () => {
        if (firstRead) {
          firstRead = false
          return initial.source
        }
        const latest = await read()
        return latest.kind === 'found' ? latest.source : null
      },
    })
    return createApiResponse({ text })
  })
}
