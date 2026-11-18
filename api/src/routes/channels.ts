import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, SetChannelMuteRequestSchema } from '@nessie/schemas'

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
import { resolveHomeAgentConversation } from '../services/private-agent-conversations.js'
import { registerChannelDirectoryRoutes } from './channel-directory.js'
import { registerChannelFileRoutes } from './channel-files.js'
import { registerChannelMemberRoutes } from './channel-members.js'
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

  app.get('/api/channels', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const query = request.query as { teamId?: string; includeArchived?: string }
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

  app.post('/api/channels', async (request, reply) => {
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

  app.patch('/api/channels/:channelId/notifications', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const { channelId } = request.params as { channelId: string }
    const body = parseInput(SetChannelMuteRequestSchema, request.body, reply)
    if (!body) {
      return reply
    }

    const membership = await prisma.channelMember.findFirst({
      where: {
        channelId,
        userId: actorContext.actor.actorId,
        channel: { is: { organizationId: actorContext.tenant.organizationId } },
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

    return createApiResponse({ muted: updated.muted })
  })

  app.patch('/api/channels/:channelId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { channelId } = request.params as { channelId: string }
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
        sendApiError(reply, 409, 'CHANNEL_ANNOUNCEMENT_POLICY', error.message)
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

    return createApiResponse(ChannelRecordSchema.parse(channel))
  })

  app.post('/api/channels/:channelId/archive', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { channelId } = request.params as { channelId: string }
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
    return createApiResponse(ChannelRecordSchema.parse(channel))
  })

  app.post('/api/channels/:channelId/unarchive', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { channelId } = request.params as { channelId: string }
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
  app.delete('/api/channels/:channelId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { channelId } = request.params as { channelId: string }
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

  app.post('/api/channels/:channelId/join', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { channelId } = request.params as { channelId: string }
    const channel = await joinPublicChannel(prisma, {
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

  app.post('/api/dm/:userId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { userId } = request.params as { userId: string }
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

  app.post('/api/channels/conversations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(StartChannelConversationBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const agentIds = body.agentIds ?? []
    const userIds = body.userIds ?? []
    const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'CHANNEL_TEAM_CONTEXT_REQUIRED', TEAM_CONTEXT_REQUIRED)
      return reply
    }
    if (await refuseAgentsNotAllowedForMember(prisma, reply, actorContext, agentIds)) return reply

    // Addressing an agent this person may start their own conversation with —
    // the Personal Assistant, a global agent such as the Agent Designer, their
    // own private agent, or a team agent whose members may start a chat —
    // opens that one-to-one conversation rather than placing the agent in a
    // new one. Member-level for that reason: it is not placement, it is the
    // person's own conversation (`AgentRecord.dmAddressable` says the same to
    // every address book).
    const outcome = agentIds.length > 0 && actorContext.actor.actorType === 'user'
      ? await resolveHomeAgentConversation(prisma, {
        sourceActor: actorContext,
        agentIds,
        mayPlaceAgents: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId,
        userId: actorContext.actor.actorId,
        userIds,
      })
      : ({ kind: 'none' } as const)
    if (outcome.kind === 'one_to_one_only') {
      sendApiError(
        reply,
        403,
        'AGENT_CONVERSATION_ONE_TO_ONE_ONLY',
        `You can start a conversation with ${outcome.agentName} on its own. Adding it to a conversation `
        + "with other people or agents is for this team's admins.",
      )
      return reply
    }
    if (outcome.kind === 'exclusive') {
      sendApiError(
        reply,
        400,
        'SYSTEM_AGENT_CONVERSATION_EXCLUSIVE',
        `${outcome.agentName} works with you one to one, so it cannot join a `
        + 'conversation with other people or agents. Message it on its own, or '
        + 'leave it out of this one.',
      )
      return reply
    }
    if (outcome.kind === 'channel') {
      return reply
        .code(201)
        .send(createApiResponse(ChannelRecordSchema.parse(outcome.channel)))
    }

    // Placing any other agent is an owner's or admin's act, matching
    // `selectAddressableAgents` in `admin/src/lib/channel-compose-recipients.ts`
    // exactly. The two must change together: when the picker offered agents
    // this route then refused, an admin starting a direct message got a
    // control that 403s — the defect the whole visibility change was opened for.
    if (agentIds.length > 0 && !requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const channel = await findOrCreatePrivateConversationChannel(prisma, {
      actorContext,identityDirectory:deps.uoaIdentityDirectory,
      agentIds,
      currentUserId: actorContext.actor.actorId,
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userIds,
    })

    if (!channel) {
      sendApiError(reply, 403, 'INVALID_CONVERSATION_RECIPIENTS', 'One or more recipients are not available')
      return reply
    }

    return reply.code(201).send(createApiResponse(ChannelRecordSchema.parse(channel)))
  })
}
