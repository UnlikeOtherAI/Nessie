import type { FastifyReply } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { organizationTeamsWhere } from '@nessie/team-admin'
import { z } from 'zod'

import { sendApiError } from './http.js'

/** Query parameter for endpoints that target a specific team within the caller's organisation. */
export const TeamTargetSchema = z.object({
  team: z.string().uuid().optional(),
})

/**
 * Verifies that `teamId` belongs to `organizationId`, answering 404 otherwise.
 * Shared platform guard used across sections that accept a team scope.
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
