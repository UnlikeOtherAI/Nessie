import type { FastifyInstance } from 'fastify'
import {
  AgentRecordSchema,
  GenerateAgentAvatarBodySchema,
  GeneratedAgentAvatarSchema,
  UpdateAgentAvatarBodySchema,
} from '../contracts/agents.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  assertAgentEditAuthority,
  generateAgentAvatar,
  randomAgentAvatarBackgroundColor,
  resolveAgentAvatarStyleSafely,
  updateAgentAvatar,
} from '@nessie/team-admin'
import { sendAgentEditAuthorityError, sendAgentAvatarGenerationError } from './agent-route-errors.js'
import type { RouteDeps } from './types.js'
import { validateAgentAvatarAttachment } from './agent-avatar-admission.js'

export const registerAgentAppearanceRoutes = (
  app: FastifyInstance, deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, isAgentAccessibleToActor } = deps

  app.patch('/api/agents/:agentId/avatar', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(UpdateAgentAvatarBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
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
          teamId: actorContext.tenant.teamId ?? null,
          sourceActor: actorContext, assuranceResolver: deps.humanAuthority?.assuranceResolver,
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
  })

  app.post('/api/agents/:agentId/avatar/generate', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const body = parseInput(GenerateAgentAvatarBodySchema, request.body ?? {}, reply)
    if (!body) return reply

    const { agentId } = request.params as { agentId: string }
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
          sourceActor: actorContext, assuranceResolver: deps.humanAuthority?.assuranceResolver,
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
      sendApiError(reply, 503, 'AGENT_AVATAR_GENERATION_UNAVAILABLE', 'The model service is not configured')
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
  })
}
