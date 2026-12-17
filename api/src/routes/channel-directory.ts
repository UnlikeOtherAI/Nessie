import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  ChannelDirectoryEntrySchema,
  LockedChannelDoorSchema,
  ProjectDirectoryMemberSchema,
  isAdminActor,
} from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/team-admin'
import { channelInTeamWhere, guestReachOf } from '@nessie/db'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  readChannelForViewer,
  readChannelRoster,
  searchChannelsForViewer,
} from '../services/channel-directory.js'
import type { RouteDeps } from './types.js'

/**
 * Reading one channel, and its roster.
 *
 * These are the doorways a protected room is reached through. It is
 * deliberately absent from `GET /api/v1/messaging/channels`, so without a direct read there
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
  // A project guest reads a room of their projects only (`ChannelDirectoryViewer.reach`).
  const guestReachArm = (tenant: object) => {
    const reach = guestReachOf(tenant)
    return reach ? { reach } : {}
  }

  app.get('/api/v1/messaging/channels/locked', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const rooms = await prisma.channel.findMany({ where: {
      organizationId: actor.tenant.organizationId, AND: [channelInTeamWhere(selectedTeamIdOf(actor.tenant))],
      dashboardId: null, systemChannelType: null, type: 'standard', visibility: 'protected',
      deletedAt: null, archivedAt: null, project: { archivedAt: null },
      members: { none: { userId: actor.actor.actorId } },
    }, select: { id: true, label: true, projectId: true, project: { select: { channelRoot: true } } },
    orderBy: [{ label: 'asc' }, { id: 'asc' }] })
    return createApiResponse(LockedChannelDoorSchema.array().parse(rooms.map(room => ({
      id: room.id, label: room.label, projectId: room.project?.channelRoot ? null : room.projectId,
    }))))
  })

  app.get('/api/v1/messaging/channels/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const query = parseInput(z.object({
      query: z.string().trim().min(2).max(200),
      limit: z.coerce.number().int().positive().max(50).optional(),
    }), request.query ?? {}, reply)
    if (!query) return reply

    const entries = await searchChannelsForViewer(
      prisma,
      {
        personDisplays:deps.personDisplays,
        uoaAssuranceResolver:deps.uoaAssuranceResolver,
        actorContext,
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
      },
      query,
    )
    return createApiResponse(ChannelDirectoryEntrySchema.array().parse(entries))
  })

  app.get('/api/v1/messaging/channels/:channelId', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { channelId } = routeParams(request.params, 'channelId')
    const entry = await readChannelForViewer(
      prisma,
      {
        personDisplays:deps.personDisplays,
        uoaAssuranceResolver:deps.uoaAssuranceResolver,
        actorContext,
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        ...guestReachArm(actorContext.tenant),
        userId: actorContext.actor.actorId,
      },
      channelId,
    )
    if (!entry) {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', CHANNEL_NOT_FOUND)
      return reply
    }

    return createApiResponse(ChannelDirectoryEntrySchema.parse(entry))
  })

  /**
   * The channel's own roster.
   *
   * The members popup used to derive this from `GET /api/v1/identity/users`, which is why
   * an admin appeared to need the owner-shaped person list. That list is not
   * widened for them (`api/src/services/users.ts` explains what the full list
   * discloses); the room answers for itself instead.
   */
  app.get('/api/v1/messaging/channels/:channelId/members', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { channelId } = routeParams(request.params, 'channelId')
    const members = await readChannelRoster(
      prisma,
      {
        personDisplays:deps.personDisplays,
        uoaAssuranceResolver:deps.uoaAssuranceResolver,
        actorContext,
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        ...guestReachArm(actorContext.tenant),
        userId: actorContext.actor.actorId,
      },
      channelId,
    )
    if (!members) {
      sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', CHANNEL_NOT_FOUND)
      return reply
    }

    return createApiResponse(ProjectDirectoryMemberSchema.array().parse(members))
  })
}
