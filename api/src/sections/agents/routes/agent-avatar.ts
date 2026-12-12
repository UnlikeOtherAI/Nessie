import type { FastifyInstance } from 'fastify'
import {
  assertAgentEditAuthority,
  generateAgentAvatar,
  randomAgentAvatarBackgroundColor,
  resolveAgentAvatarStyleSafely,
  updateAgentAvatar,
} from '@nessie/team-admin'
import { z } from 'zod'

import {
  createApiResponse,
  parseInput,
  parseRequest,
  sendApiError,
} from '../../../platform/http.js'
import { canAccessAttachment, isRelinkableAttachment } from '../../../services/attachments.js'
import {
  AgentRecordSchema,
  GenerateAgentAvatarBodySchema,
  GeneratedAgentAvatarSchema,
  UpdateAgentAvatarBodySchema,
} from '../contracts/agents.js'
import type { AgentsSectionDeps } from '../deps.js'
import {
  sendAgentAvatarGenerationError,
  sendAgentEditAuthorityError,
} from './agent-route-errors.js'

const AgentParamsSchema = z.object({ agentId: z.string().min(1) })

export const validateAgentAvatarAttachment = async (input: {
  actorContext: NonNullable<ReturnType<AgentsSectionDeps['requireActorContext']>>
  attachmentId: string
  deps: Pick<AgentsSectionDeps, 'prisma'>
  reply: Parameters<typeof sendApiError>[0]
}): Promise<boolean> => {
  const attachment = await input.deps.prisma.attachment.findUnique({
    where: { id: input.attachmentId },
  })
  if (
    !attachment
    || !isRelinkableAttachment(attachment)
    || !(await canAccessAttachment(input.deps.prisma, attachment, {
      organizationId: input.actorContext.tenant.organizationId,
      userId: input.actorContext.actor.actorId,
    }))
  ) {
    sendApiError(input.reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    return false
  }
  if (attachment.kind !== 'image') {
    sendApiError(input.reply, 400, 'INVALID_AVATAR', 'Avatar must be an image')
    return false
  }
  return true
}

export const registerAgentAvatarRoutes = (
  app: FastifyInstance,
  deps: Pick<
    AgentsSectionDeps,
    | 'config'
    | 'fileService'
    | 'isAgentAccessibleToActor'
    | 'ledgerIdentity'
    | 'prisma'
    | 'requireActorContext'
    | 'sharedModelClient'
  >,
): void => {
  const { prisma, requireActorContext, isAgentAccessibleToActor } = deps

  app.patch(
    '/:agentId/avatar',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) {
        return reply
      }

      const parsed = parseRequest(
        { body: UpdateAgentAvatarBodySchema, params: AgentParamsSchema },
        request,
        reply,
      )
      if (!parsed) {
        return reply
      }

      const { body, params: { agentId } } = parsed
      const existingAgent = await prisma.agent.findUnique({
        where: { id: agentId },
        select: { systemManaged: true },
      })
      if (!existingAgent || !(await isAgentAccessibleToActor(actorContext, agentId))) {
        sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
        return reply
      }
      // Same rule as the main edit route: seeing an agent is not permission to
      // rewrite it, and being an organization owner is not the only way to have
      // that permission. `updateAgentAvatar` asks `canEditAgent` itself.

      if (
        body.avatarAttachmentId
        && !(await validateAgentAvatarAttachment({
          actorContext,
          attachmentId: body.avatarAttachmentId,
          deps,
          reply,
        }))
      ) {
        return reply
      }

      let agent
      try {
        agent = await updateAgentAvatar(
          prisma,
          agentId,
          {
            organizationId: actorContext.tenant.organizationId,
            uoaIdentity: actorContext.actionContext.uoaIdentity,
            userId: actorContext.actor.actorId,
          },
          body.avatarAttachmentId,
          body.avatarAttachmentId
            ? body.avatarBackgroundColor ?? randomAgentAvatarBackgroundColor()
            : body.avatarBackgroundColor,
        )
      } catch (error) {
        if (sendAgentEditAuthorityError(reply, error)) return reply
        throw error
      }
      if (!agent) {
        sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
        return reply
      }

      return createApiResponse(AgentRecordSchema.parse(agent))
    },
  )

  app.post(
    '/:agentId/avatar/generate',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply

      const params = parseInput(AgentParamsSchema, request.params, reply, 'params')
      if (!params) return reply
      const body = parseInput(GenerateAgentAvatarBodySchema, request.body ?? {}, reply)
      if (!body) return reply

      const { agentId } = params
      const existingAgent = await prisma.agent.findFirst({
        where: { id: agentId, organizationId: actorContext.tenant.organizationId },
        select: {
          id: true,
          name: true,
          organizationId: true,
          ownerUserId: true,
          role: true,
          systemManaged: true,
          systemPrompt: true,
          visibility: true,
        },
      })
      if (!existingAgent || !(await isAgentAccessibleToActor(actorContext, agentId))) {
        sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
        return reply
      }
      // Generation is billed work on somebody else's agent, so authority is
      // checked before the model call rather than at the PATCH that confirms it.
      try {
        await assertAgentEditAuthority(
          prisma,
          {
            organizationId: actorContext.tenant.organizationId,
            uoaIdentity: actorContext.actionContext.uoaIdentity,
            userId: actorContext.actor.actorId,
          },
          existingAgent,
        )
      } catch (error) {
        if (sendAgentEditAuthorityError(reply, error)) return reply
        throw error
      }
      if (!deps.sharedModelClient) {
        sendApiError(
          reply,
          503,
          'AGENT_AVATAR_GENERATION_UNAVAILABLE',
          'The model service is not configured',
        )
        return reply
      }

      try {
        const generated = await generateAgentAvatar({
          actorContext,
          agent: {
            id: existingAgent.id,
            name: body.name ?? existingAgent.name,
            role: body.role ?? existingAgent.role,
            systemPrompt: body.systemPrompt ?? existingAgent.systemPrompt,
          },
          instructions: body.instructions,
          config: deps.config.model,
          fileService: deps.fileService,
          ledgerIdentity: deps.ledgerIdentity,
          modelClient: deps.sharedModelClient,
          // Their remembered look. The dialog's own box stays what it has always
          // been — guidance for this one picture — so regenerating from the form
          // does not quietly change the style every later portrait is drawn in.
          style: (await resolveAgentAvatarStyleSafely(prisma, {
            organizationId: actorContext.tenant.organizationId,
            teamId: actorContext.tenant.teamId ?? null,
            userId: actorContext.actor.actorId,
          })) ?? undefined,
        })
        return createApiResponse(GeneratedAgentAvatarSchema.parse(generated))
      } catch (error) {
        if (sendAgentAvatarGenerationError(reply, error)) return reply
        throw error
      }
    },
  )
}
