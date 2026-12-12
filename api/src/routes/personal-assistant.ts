import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor } from '@nessie/schemas'

import { DeletePersonalAssistantPresenceBodySchema } from '../contracts/team.js'
import { PersonalAssistantBootstrapResponseSchema } from '../contracts/agents.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { ensurePersonalAssistantBootstrap } from '../services/personal-assistant.js'
import {
  addPersonalAssistantPresence,
  removePersonalAssistantPresence,
} from '../services/personal-assistant-presence.js'
import type { RouteDeps } from './types.js'

/**
 * The organization-singleton PA has one route home. Keeping its DM bootstrap
 * and shared-channel-presence routes together makes the exception explicit and
 * prevents a second binding writer from being added to generic channel routes.
 */
export const registerPersonalAssistantRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { getChannelIfMember, loadPersonalAssistantState, prisma, requireActorContext, requireUserActor } = deps

  app.get('/api/v1/messaging/personal-assistant', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    return createApiResponse(await loadPersonalAssistantState(actorContext))
  })

  app.post('/api/v1/messaging/personal-assistant/bootstrap', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply

    const bootstrap = await ensurePersonalAssistantBootstrap(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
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

  app.post('/api/v1/messaging/channels/:channelId/personal-assistant', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply

    const { channelId } = routeParams(request.params, 'channelId')
    const channel = await getChannelIfMember(
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      channelId,
      selectedTeamIdOf(actorContext.tenant),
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
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    const result = await addPersonalAssistantPresence(prisma, {
      channelId,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    }, { actor: actorContext, admission: deps.humanAuthority })
    if (result.kind === 'unavailable') {
      sendApiError(reply, 503, 'PERSONAL_ASSISTANT_AUTHORITY_UNAVAILABLE', 'Current owner authority is unavailable.')
      return reply
    }
    if (result.kind === 'forbidden') {
      sendApiError(reply, 403, 'PERSONAL_ASSISTANT_PRESENCE_FORBIDDEN', 'Sign in as the assistant owner to add this presence.')
      return reply
    }
    if (result.kind !== 'created') {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel not found')
      return reply
    }
    return reply.code(201).send(createApiResponse(result.presence))
  })

  app.delete('/api/v1/messaging/channels/:channelId/personal-assistant', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply

    const body = parseInput(
      DeletePersonalAssistantPresenceBodySchema,
      request.body ?? {},
      reply,
    )
    if (!body) return reply
    const { channelId } = routeParams(request.params, 'channelId')
    const result = await removePersonalAssistantPresence(prisma, {
      actorUserId: actorContext.actor.actorId,
      channelId,
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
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
    return reply.code(204).send()
  })
}
