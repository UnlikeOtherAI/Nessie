import type { FastifyInstance } from 'fastify'
import { isAdminActor } from '@nessie/schemas'
import { z } from 'zod'

import { emitAuditEvent } from '../../../platform/audit.js'
import {
  createApiResponse,
  parseInput,
  parseRequest,
  sendApiError,
  sendCreated,
  sendNoContent,
} from '../../../platform/http.js'
import {
  DeletePersonalAssistantPresenceBodySchema,
  PersonalAssistantBootstrapResponseSchema,
} from '../contracts/agents.js'
import type { AgentsSectionDeps } from '../deps.js'
import { ensurePersonalAssistantAvatar } from '../services/personal-assistant-avatar.js'
import { ensurePersonalAssistantBootstrap } from '../services/personal-assistant.js'
import {
  addPersonalAssistantPresence,
  removePersonalAssistantPresence,
} from '../services/personal-assistant-presence.js'
import { sendAgentAvatarGenerationError } from './agent-route-errors.js'

const ChannelParamsSchema = z.object({ channelId: z.string().min(1) })

/**
 * The organization-singleton PA has one route home. Keeping its DM bootstrap
 * and shared-channel-presence routes together makes the exception explicit and
 * prevents a second binding writer from being added to generic channel routes.
 */
export const registerPersonalAssistantRoutes = (
  app: FastifyInstance,
  deps: Pick<
    AgentsSectionDeps,
    | 'config'
    | 'fileService'
    | 'getChannelIfMember'
    | 'ledgerIdentity'
    | 'loadPersonalAssistantState'
    | 'prisma'
    | 'requireActorContext'
    | 'requireUserActor'
    | 'sharedModelClient'
  >,
): void => {
  const { getChannelIfMember, loadPersonalAssistantState, prisma, requireActorContext, requireUserActor } = deps

  app.get('/personal-assistant', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    return createApiResponse(await loadPersonalAssistantState(actorContext))
  })

  app.post('/personal-assistant/bootstrap', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply

    let bootstrap: Awaited<ReturnType<typeof ensurePersonalAssistantBootstrap>>
    try {
      bootstrap = await ensurePersonalAssistantBootstrap(prisma, {
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      })
      await ensurePersonalAssistantAvatar({
        actorContext,
        config: deps.config.model,
        fileService: deps.fileService,
        ledgerIdentity: deps.ledgerIdentity,
        modelClient: deps.sharedModelClient,
        organizationId: actorContext.tenant.organizationId,
        prisma,
      })
    } catch (error) {
      if (sendAgentAvatarGenerationError(reply, error)) return reply
      throw error
    }
    const state = await loadPersonalAssistantState(actorContext)
    if (!state?.agent || !state.channel || !state.thread) {
      sendApiError(
        reply,
        500,
        'PERSONAL_ASSISTANT_BOOTSTRAP_FAILED',
        'Failed to load personal assistant state after bootstrap',
      )
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'personal_assistant.bootstrap',
      outcome: 'success',
      resourceId: bootstrap.agentId,
      resourceType: 'agent',
    })

    return reply.code(200).send(
      createApiResponse(
        PersonalAssistantBootstrapResponseSchema.parse({
          agent: state.agent,
          channel: state.channel,
          configSummary: state.configSummary,
          instance: null,
          thread: state.thread,
        }),
      ),
    )
  })

  app.post('/personal-assistant/channels/:channelId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply

    const parsed = parseRequest({ params: ChannelParamsSchema }, request, reply)
    if (!parsed) return reply
    const { channelId } = parsed.params
    const channel = await getChannelIfMember(
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      channelId,
    )
    if (!channel) {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel not found')
      return reply
    }
    if (channel.systemChannelType !== null) {
      sendApiError(reply, 403, 'CHANNEL_SYSTEM_MANAGED', 'Personal Assistants cannot be added to system-managed conversations')
      return reply
    }

    await ensurePersonalAssistantBootstrap(prisma, {
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    })
    const result = await addPersonalAssistantPresence(prisma, {
      channelId,
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    })
    if (result.kind !== 'created') {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel not found')
      return reply
    }
    return sendCreated(reply, result.presence)
  })

  app.delete('/personal-assistant/channels/:channelId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply

    const params = parseInput(ChannelParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(
      DeletePersonalAssistantPresenceBodySchema,
      request.body ?? {},
      reply,
    )
    if (!body) return reply
    const { channelId } = params
    const result = await removePersonalAssistantPresence(prisma, {
      actorUserId: actorContext.actor.actorId,
      channelId,
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      principalUserId: body.principalUserId ?? actorContext.actor.actorId,
    })
    if (result.kind === 'forbidden') {
      sendApiError(reply, 403, 'PERSONAL_ASSISTANT_PRESENCE_FORBIDDEN', 'You cannot remove this Personal Assistant presence')
      return reply
    }
    if (result.kind === 'not_found') {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel not found')
      return reply
    }
    return sendNoContent(reply)
  })
}
