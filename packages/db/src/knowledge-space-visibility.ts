import type { Prisma } from '@prisma/client'
import { isAdminRole } from '@nessie/schemas'
import { buildVisibleAgentWhere } from './agent-visibility.js'
import { knowledgeSpaceInTeamWhere, NO_SELECTED_TEAM_ID, teamScopeViewer } from './team-scope.js'

export type VisibleKnowledgeSpaceWhereInput = {
  organizationId: string
  /** The selected team; null matches nothing (docs/standards/team-model.md). */
  teamId: string | null
  /** UOA has freshly proved the user's org membership for this request. */
  uoaMembershipVerified?: boolean
  /** Current role from the caller's live organisation proof, never a cached profile. */
  organizationRole?: string | null
  userId: string
  /** Live-checked in the current request (`false` elides nested `guest_setups` subqueries). */
  viewerIsGuest?: boolean
}

/**
 * The Prisma form of a human's knowledge-space read access. Query callers use
 * this for relation filters, while @nessie/knowledge keeps the synchronous
 * `canReadSpace` form for already-loaded records. Agent-owned spaces derive
 * their human audience from the same live agent-visibility predicate used by
 * agent lists and detail reads; their stored visibility never widens access.
 *
 * The selected team is checked before every arm: `organization` visibility
 * means the whole team, and a creator or explicit member of another team's
 * space reaches nothing from here.
 */
export const visibleKnowledgeSpaceWhere = (
  input: VisibleKnowledgeSpaceWhereInput,
): Prisma.KnowledgeSpaceWhereInput => ({
  deletedAt: null,
  organizationId: input.organizationId,
  AND: [knowledgeSpaceInTeamWhere(
    input.teamId ?? NO_SELECTED_TEAM_ID,
    teamScopeViewer(input.userId, input.viewerIsGuest),
  )],
  OR: [
    {
      ownerAgentId: { not: null },
      OR: [
        { members: { some: { userId: input.userId } } },
        { ownerAgent: { is: buildVisibleAgentWhere(input) } },
      ],
    },
    {
      ownerAgentId: null,
      OR: [
        { createdBy: input.userId },
        { members: { some: { userId: input.userId } } },
        { visibility: 'organization' },
        {
          visibility: 'project',
          ...(isAdminRole(input.organizationRole)
            ? {} : { project: { members: { some: { userId: input.userId } } } }),
        },
      ],
    },
  ],
})
