import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { channelInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { isAdminActor, parseChannelId, SetChannelMuteRequestSchema } from '@nessie/schemas'
import { publishDirectoryChange, publishUserDirectoryChange } from '../realtime/publish-invalidation.js'

import {
  ChannelRecordSchema,
  CreateChannelBodySchema,
  StartChannelConversationBodySchema,
  UpdateChannelBodySchema,
} from '../contracts/team.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { refuseAgentsNotAllowedForMember } from '../lib/member-agent-allowance.js'
import {
  findOrCreatePrivateConversationChannel,
  findOrCreateDmChannel,
} from '../services/channel-dms.js'
import {
  ChannelAnnouncementPolicyError,
  ChannelSlugConflictError,
  ChannelValidationError,
  createChannelForUser,
  deleteChannel,
  joinPublicChannel,
  listChannelsForUser,
  setChannelArchived,
  updateChannel,
} from '../services/channels.js'
import { emitAuditEvent } from '../services/audit.js'
import { ChannelDecisionPolicyError, ChannelTeamAccessError } from '@nessie/team-admin'
import {
  isMemberSharedAgentSingleDm,
  resolveHomeAgentConversation,
} from '../services/private-agent-conversations.js'
import { registerChannelDirectoryRoutes } from './channel-directory.js'
import { registerChannelFileRoutes } from './channel-files.js'
import { registerChannelMemberRoutes } from './channel-members.js'
import { registerChannelWebhookRoutes } from './channel-webhooks.js'
import { registerGlobalAgentRoutes } from './global-agents.js'
import { registerPersonalAssistantRoutes } from './personal-assistant.js'
import type { RouteDeps } from './types.js'

export const registerChannelRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const {
    prisma,
    requireActorContext,
    requireOrgAdmin,
    requireUserActor,
  } = deps

  // A team context is what places a channel — in a project, or in the pair a DM
  // belongs to. There is no organisation-wide default: falling back to a fixed
  // UUID put every tenant's orphaned channels in one imaginary team.
  const TEAM_CONTEXT_REQUIRED =
    'A team context is required. Open a team first, or create a shared channel.'

  registerPersonalAssistantRoutes(app, deps)
  registerGlobalAgentRoutes(app, deps)
  registerChannelMemberRoutes(app, deps)
  registerChannelDirectoryRoutes(app, deps)
  registerChannelFileRoutes(app, deps)
  registerChannelWebhookRoutes(app, deps)

  app.get('/api/v1/messaging/channels', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const query = scalarQuery.parse(request.query)
    const channels = await listChannelsForUser(
      prisma,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      // `?teamId` narrows inside the session's team; it never replaces it.
      { selectedTeamId: selectedTeamIdOf(actorContext.tenant), ...(query.teamId ? { teamId: query.teamId } : {}) },
      // sp-channels: archived channels are excluded unless explicitly requested
      query.includeArchived === 'true',
      {
        personDisplays:deps.personDisplays,uoaAssuranceResolver:deps.uoaAssuranceResolver,
        isOrganizationAdmin: isAdminActor(actorContext),
        actorContext,
      },
    )

    return createApiResponse(ChannelRecordSchema.array().parse(channels))
  })

  app.post('/api/v1/messaging/channels', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(CreateChannelBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const teamId = body.teamId
    const projectId = body.projectId
    const placement = body.scope === 'standalone'
      ? { scope: 'standalone' as const }
      : teamId && projectId
        ? { projectId, teamId }
        : null
    if (!placement) {
      sendApiError(reply, 400, 'CHANNEL_TEAM_CONTEXT_REQUIRED', TEAM_CONTEXT_REQUIRED)
      return reply
    }

    let channel
    try {
      channel = await createChannelForUser(prisma, {
        isOrganizationAdmin: isAdminActor(actorContext),
        label: body.label,
        visibility: body.visibility ?? 'public',
        organizationId: actorContext.tenant.organizationId,
        ...placement,
        selectedTeamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
      })
    } catch (error) {
      // sp-channels: surface invalid channel names as a 400 instead of a 500
      if (error instanceof ChannelValidationError) {
        sendApiError(reply, 400, 'INVALID_CHANNEL_NAME', error.message)
        return reply
      }
      if (error instanceof ChannelSlugConflictError) {
        sendApiError(reply, 409, 'CHANNEL_SLUG_CONFLICT', error.message)
        return reply
      }
      if (error instanceof ChannelTeamAccessError) {
        sendApiError(reply, 403, 'CHANNEL_TEAM_FORBIDDEN', error.message)
        return reply
      }
      throw error
    }

    if (!channel) {
      sendApiError(reply, 400, 'HIERARCHY_VIOLATION', 'Team does not belong to this organization')
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'channel.created',
      resourceId: channel.id,
      resourceType: 'channel',
      outcome: 'success',
      metadata: { label: channel.label, visibility: channel.visibility },
    })

    return reply.code(201).send(createApiResponse(ChannelRecordSchema.parse(channel)))
  })

  // ─── sp-channels: channel lifecycle ───────────────────────────────────────

  app.patch('/api/v1/messaging/channels/:channelId/notifications', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const { channelId } = routeParams(request.params, 'channelId')
    const body = parseInput(SetChannelMuteRequestSchema, request.body, reply)
    if (!body) {
      return reply
    }

    const membership = await prisma.channelMember.findFirst({
      where: {
        channelId,
        userId: actorContext.actor.actorId,
        channel: {
          is: {
            organizationId: actorContext.tenant.organizationId,
            ...channelInTeamWhere(selectedTeamIdOf(actorContext.tenant), teamViewerOf(actorContext)),
          },
        },
      },
      select: { id: true, channel: { select: { mandatoryAnnouncements: true } } },
    })
    if (!membership) {
      sendApiError(reply, 404, 'CHANNEL_MEMBER_NOT_FOUND', 'Channel membership not found')
      return reply
    }
    if (body.muted && membership.channel.mandatoryAnnouncements) {
      sendApiError(reply, 409, 'CHANNEL_NOTIFICATIONS_REQUIRED',
        'This channel sends mandatory admin announcements to everyone in its scope')
      return reply
    }

    const updated = await prisma.channelMember.update({
      where: { id: membership.id },
      data: { muted: body.muted },
      select: { muted: true },
    })
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'channel.updated',
      resourceId: channelId,
      resourceType: 'channel',
      outcome: 'success',
      metadata: { muted: updated.muted, setting: 'notifications' },
    })

    publishUserDirectoryChange(deps.realtimeHub, actorContext, { kind: 'channel', id: parseChannelId(channelId) })
    return createApiResponse({ muted: updated.muted })
  })

  app.patch('/api/v1/messaging/channels/:channelId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { channelId } = routeParams(request.params, 'channelId')
    const body = parseInput(UpdateChannelBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    let channel
    try {
      channel = await updateChannel(prisma, {
        actorContext,
        channelId,
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
        ...(body.label !== undefined ? { label: body.label } : {}),
        ...(body.topic !== undefined ? { topic: body.topic } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
        ...(body.adminOnlyPosting !== undefined ? { adminOnlyPosting: body.adminOnlyPosting } : {}),
        ...(body.mandatoryAnnouncements !== undefined
          ? { mandatoryAnnouncements: body.mandatoryAnnouncements } : {}),
        ...(body.decisionPolicy !== undefined ? { decisionPolicy: body.decisionPolicy } : {}),
      })
    } catch (error) {
      if (error instanceof ChannelAnnouncementPolicyError) {
        sendApiError(reply, 409, 'CHANNEL_ANNOUNCEMENT_POLICY', error.message, undefined, { reason: error.reason })
        return reply
      }
      if (error instanceof ChannelDecisionPolicyError) {
        sendApiError(reply, 400, 'INVALID_CHANNEL_DECISION_POLICY', error.message)
        return reply
      }
      if (error instanceof ChannelValidationError) {
        sendApiError(reply, 400, 'INVALID_CHANNEL_NAME', error.message)
        return reply
      }
      if (error instanceof ChannelSlugConflictError) {
        sendApiError(reply, 409, 'CHANNEL_SLUG_CONFLICT', error.message)
        return reply
      }
      throw error
    }

    if (!channel) {
      sendApiError(reply, 403, 'CHANNEL_FORBIDDEN', 'Channel not found or insufficient permissions')
      return reply
    }

    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'channel', id: parseChannelId(channel.id) })
    return createApiResponse(ChannelRecordSchema.parse(channel))
  })

  app.post('/api/v1/messaging/channels/:channelId/archive', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { channelId } = routeParams(request.params, 'channelId')
    const channel = await setChannelArchived(prisma, {
      archived: true,
      channelId,
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    if (!channel) {
      sendApiError(reply, 403, 'CHANNEL_FORBIDDEN', 'Channel not found or insufficient permissions')
      return reply
    }
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'channel.updated',
      resourceId: channel.id,
      resourceType: 'channel',
      outcome: 'success',
      metadata: { archived: true },
    })
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'channel', id: parseChannelId(channel.id) })
    return createApiResponse(ChannelRecordSchema.parse(channel))
  })

  app.post('/api/v1/messaging/channels/:channelId/unarchive', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { channelId } = routeParams(request.params, 'channelId')
    let channel
    try {
      channel = await setChannelArchived(prisma, {
        archived: false,
        channelId,
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
      })
    } catch (error) {
      // An archived channel does not hold its name, so somebody may have taken
      // it while this one was away. Say which name, not "internal error".
      if (error instanceof ChannelSlugConflictError) {
        sendApiError(reply, 409, 'CHANNEL_SLUG_CONFLICT', error.message)
        return reply
      }
      throw error
    }
    if (!channel) {
      sendApiError(reply, 403, 'CHANNEL_FORBIDDEN', 'Channel not found or insufficient permissions')
      return reply
    }
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'channel.updated',
      resourceId: channel.id,
      resourceType: 'channel',
      outcome: 'success',
      metadata: { archived: false },
    })
    return createApiResponse(ChannelRecordSchema.parse(channel))
  })

  // Soft delete: `deletedAt` (with `archivedAt`) is stamped and every read hides
  // the channel; its history, members and bindings are kept for a future
  // restore. Equal rights: the same gate rename and archive take.
  app.delete('/api/v1/messaging/channels/:channelId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { channelId } = routeParams(request.params, 'channelId')
    const channel = await deleteChannel(prisma, {
      channelId,
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    if (!channel) {
      sendApiError(reply, 403, 'CHANNEL_FORBIDDEN', 'Channel not found or insufficient permissions')
      return reply
    }
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'channel.deleted',
      resourceId: channel.id,
      resourceType: 'channel',
      outcome: 'success',
      metadata: { softDeleted: true },
    })
    return reply.code(204).send()
  })

  app.post('/api/v1/messaging/channels/:channelId/join', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { channelId } = routeParams(request.params, 'channelId')
    if (!requireUserActor(actorContext, reply)) return reply
    const channel = await joinPublicChannel(prisma, {
      actorContext,
      channelId,
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    if (!channel) {
      sendApiError(reply, 403, 'CHANNEL_JOIN_FORBIDDEN', 'Channel is not a joinable public channel')
      return reply
    }
    return createApiResponse(ChannelRecordSchema.parse(channel))
  })

  app.post('/api/v1/messaging/dm/:userId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { userId } = routeParams(request.params, 'userId')
    const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'CHANNEL_TEAM_CONTEXT_REQUIRED', TEAM_CONTEXT_REQUIRED)
      return reply
    }

    const channel = await findOrCreateDmChannel(prisma, {
      actorContext,identityDirectory:deps.uoaIdentityDirectory,
      organizationId: actorContext.tenant.organizationId,
      teamId,
      currentUserId: actorContext.actor.actorId,
      targetUserId: userId,
    })

    if (!channel) {
      sendApiError(reply, 403, 'USER_NOT_IN_ORGANIZATION', 'Target user is not a member of this organization')
      return reply
    }

    return createApiResponse(ChannelRecordSchema.parse(channel))
  })

  app.post('/api/v1/messaging/channels/conversations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(StartChannelConversationBodySchema, request.body, reply)
    if (!body) return reply

    const agentIds = body.agentIds ?? []
    const userIds = body.userIds ?? []
    const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'CHANNEL_TEAM_CONTEXT_REQUIRED', TEAM_CONTEXT_REQUIRED)
      return reply
    }
    if (await refuseAgentsNotAllowedForMember(prisma, reply, actorContext, agentIds)) return reply

    // Open an existing per-person home DM (PA, global agent, or own private agent) at member level.
    const agentConversationInput = {
      sourceActor: actorContext,
      agentIds,
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
      userIds,
    }
    const outcome = agentIds.length > 0 && actorContext.actor.actorType === 'user'
      ? await resolveHomeAgentConversation(prisma, agentConversationInput)
      : ({ kind: 'none' } as const)
    if (outcome.kind === 'exclusive') {
      sendApiError(
        reply, 400, 'SYSTEM_AGENT_CONVERSATION_EXCLUSIVE',
        `${outcome.agentName} works with you one to one, so it cannot join a `
        + 'conversation with other people or agents. Message it on its own, or leave it out of this one.',
      )
      return reply
    }
    if (outcome.kind === 'channel') {
      return reply.code(201).send(createApiResponse(ChannelRecordSchema.parse(outcome.channel)))
    }

    // Owner, admin, or a member starting a 1:1 DM with a shared agent that is theirs to
    // open: their own, or one an admin opened to the team's people (matching
    // `selectAddressableAgents` in `admin/src/lib/channel-compose-recipients.ts`).
    const memberSharedAgentDm = agentIds.length > 0
      && !isAdminActor(actorContext)
      && actorContext.actor.actorType === 'user'
      && await isMemberSharedAgentSingleDm(prisma, agentConversationInput)
    if (agentIds.length > 0 && !memberSharedAgentDm && !requireOrgAdmin(actorContext, reply)) return reply

    const channel = await findOrCreatePrivateConversationChannel(prisma, {
      actorContext, identityDirectory: deps.uoaIdentityDirectory,
      agentIds, currentUserId: actorContext.actor.actorId,
      organizationId: actorContext.tenant.organizationId, teamId, userIds,
    })
    if (!channel) {
      sendApiError(reply, 403, 'INVALID_CONVERSATION_RECIPIENTS', 'One or more recipients are not available')
      return reply
    }
    return reply.code(201).send(createApiResponse(ChannelRecordSchema.parse(channel)))
  })
}
