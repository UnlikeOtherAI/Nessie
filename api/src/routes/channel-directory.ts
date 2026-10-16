import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  ChannelDirectoryEntrySchema,
  ProjectDirectoryMemberSchema,
  isAdminActor,
} from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  readChannelForViewer,
  readChannelRoster,
  searchChannelsForViewer,
} from '../services/channel-directory.js'
import type { RouteDeps } from './types.js'
import { sendMemberManagementError } from './member-management-errors.js'

/**
 * Reading one channel, and its roster.
 *
 * These are the doorways a protected room is reached through. It is
 * deliberately absent from `GET /api/channels`, so without a direct read there
 * would be no way to open one at all — a lock nobody can knock on, which is the
 * unreachable capability Rule zero names.
 *
 * Both refuse with `404 CHANNEL_NOT_FOUND`, never `403`. A 403 confirms the
 * room exists, and for a direct message its very label discloses who is talking
 * to whom.
 *
 * They live in their own module because `routes/channels.ts` is at the file-size
 * cap, and because "what may somebody outside this room see of it" is a
 * different responsibility from the room's own lifecycle.
 */
export const registerChannelDirectoryRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  const CHANNEL_NOT_FOUND = 'Channel not found'

  app.get('/api/channels/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const query = parseInput(z.object({
      query: z.string().trim().min(2).max(200),
      limit: z.coerce.number().int().positive().max(50).optional(),
    }), request.query ?? {}, reply)
    if (!query) return reply

    let entries: Awaited<ReturnType<typeof searchChannelsForViewer>>
    try {
      entries = await searchChannelsForViewer(
        prisma,
        {
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
        },
        query,
      )
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
    return createApiResponse(ChannelDirectoryEntrySchema.array().parse(entries))
  })

  app.get('/api/channels/:channelId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { channelId } = request.params as { channelId: string }
    let entry: Awaited<ReturnType<typeof readChannelForViewer>>
    try {
      entry = await readChannelForViewer(
        prisma,
        {
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
        actorContext,
        },
        channelId,
      )
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
    if (!entry) {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', CHANNEL_NOT_FOUND)
      return reply
    }

    return createApiResponse(ChannelDirectoryEntrySchema.parse(entry))
  })

  /**
   * The channel's own roster.
   *
   * The members popup used to derive this from `GET /api/users`, which is why
   * an admin appeared to need the owner-shaped person list. That list is not
   * widened for them (`api/src/services/users.ts` explains what the full list
   * discloses); the room answers for itself instead.
   */
  app.get('/api/channels/:channelId/members', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { channelId } = request.params as { channelId: string }
    let members: Awaited<ReturnType<typeof readChannelRoster>>
    try {
      members = await readChannelRoster(
        prisma,
        {
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
        actorContext,
        },
        channelId,
      )
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
    if (!members) {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', CHANNEL_NOT_FOUND)
      return reply
    }

    return createApiResponse(ProjectDirectoryMemberSchema.array().parse(members))
  })
}
