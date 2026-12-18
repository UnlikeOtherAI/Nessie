import type { FastifyReply } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { organizationTeamsWhere } from '@nessie/team-admin'
import { z } from 'zod'

import { sendApiError } from '../lib/api.js'
import { resolveUoaRosterTeam, type UoaRosterTeam } from '../services/uoa-org-roster.js'
import { AVATAR_CACHE_CONTROL } from './avatar-response.js'

/**
 * `?team=<id>`: the team a team-scoped request is about. Admin › People shows
 * any team the viewer may read, so its reads and writes must reach the team on
 * screen rather than whichever one the session is working in. Absent, the
 * working team is meant, as before. Naming a team grants nothing: each route
 * still asks whether the caller may act on that exact team.
 *
 * Read by the team roster (`/api/v1/identity/team/members*`, `/api/v1/identity/team/invitations*`) and
 * the team's automatic access rules (`/api/v1/identity/team/automatic-membership*`).
 */
export const TeamTargetSchema = z.object({
  team: z.string().uuid().optional(),
})

/**
 * A named team must be one of the organisation's own. Anything else is a 404
 * saying so, answered before anything else happens — never a quiet fall-back
 * to the working team.
 */
export const requireOrganizationTeam = async (
  prisma: Pick<PrismaClient, 'team'>,
  reply: FastifyReply,
  input: { organizationId: string; teamId: string },
): Promise<boolean> => {
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, ...organizationTeamsWhere(input.organizationId) },
    select: { id: true },
  })
  if (team) return true
  sendApiError(reply, 404, 'TEAM_NOT_FOUND', "This team isn't in your organisation.")
  return false
}

/** The provider team a request targets, and the local team it is. */
export type TargetTeam = UoaRosterTeam & { teamId: string }

/**
 * The UnlikeOtherAI team a roster request is about: the named team when
 * `?team=` is given, otherwise the working one. A team with no UnlikeOtherAI
 * link is a 404.
 */
export const requireRosterTeam = async (
  deps: { prisma: PrismaClient },
  actorContext: AuthorizedActionContext,
  reply: FastifyReply,
  options: { cacheableMiss?: boolean; teamId?: string } = {},
): Promise<TargetTeam | null> => {
  const organizationId = actorContext.tenant.organizationId
  if (options.teamId && !await requireOrganizationTeam(deps.prisma, reply, {
    organizationId,
    teamId: options.teamId,
  })) return null
  const teamId = options.teamId ?? actorContext.tenant.teamId ?? actorContext.actionContext.teamId
  const team = teamId ? await resolveUoaRosterTeam(deps.prisma, { organizationId, teamId }) : null
  if (!team || !teamId) {
    // The avatar relay's misses are cacheable like every other avatar relay's:
    // the browser re-asks on each mount and the answer will not change soon.
    if (options.cacheableMiss) reply.header('cache-control', AVATAR_CACHE_CONTROL)
    sendApiError(reply, 404, 'TEAM_NOT_LINKED', "This team isn't connected to UnlikeOtherAI.")
    return null
  }
  return { ...team, teamId }
}
