import type { FastifyReply } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { organizationTeamsWhere } from '@nessie/team-admin'
import { z } from 'zod'

import { sendApiError } from '../lib/api.js'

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
