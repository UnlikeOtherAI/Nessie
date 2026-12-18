import type { Prisma } from '@prisma/client'
import { projectInTeamWhere } from './team-scope.js'

/** Canonical autonomous project reach: an active binding in the selected team. */
export const agentBoundProjectWhere = (agentId: string, teamId: string): Prisma.ProjectWhereInput => ({
  deletedAt: null,
  channels: { some: { deletedAt: null, archivedAt: null, agentBindings: { some: { agentId } } } },
  AND: [projectInTeamWhere(teamId, null)],
})
