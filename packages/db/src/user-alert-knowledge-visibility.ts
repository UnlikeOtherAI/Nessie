import type { Prisma } from '@prisma/client'
import { visibleKnowledgeSpaceWhere } from './knowledge-space-visibility.js'
import { alertAuthorityIncludesTeam, type UserAlertVisibilityInput } from './user-alert-authority.js'
import { knowledgeSpaceInTeamWhere, NO_SELECTED_TEAM_ID } from './team-scope.js'

/** A publication notice follows current read access to its owning space. */
export const publishedKnowledgeAlertWhere = (
  input: UserAlertVisibilityInput,
): Prisma.UserAlertWhereInput => ({
  kind: 'knowledge_published',
  knowledgePage: {
    is: {
      deletedAt: null,
      organizationId: input.organizationId,
      status: 'published',
      space: {
        is: input.teamId
          ? visibleKnowledgeSpaceWhere({ ...input, teamId: input.teamId,
            uoaMembershipVerified: alertAuthorityIncludesTeam(input, input.teamId) })
          : input.currentAuthority
            ? { OR: input.currentAuthority.localTeamIds.map((teamId) =>
              visibleKnowledgeSpaceWhere({ ...input, teamId,
                uoaMembershipVerified: alertAuthorityIncludesTeam(input, teamId) })) }
            : visibleKnowledgeSpaceWhere({ ...input, teamId: NO_SELECTED_TEAM_ID }),
      },
    },
  },
})

/** Shares are independent of space readability, but still belong to this team. */
export const sharedKnowledgeAlertScope = (
  input: UserAlertVisibilityInput,
): Prisma.KnowledgePageWhereInput => ({
  deletedAt: null,
  organizationId: input.organizationId,
  status: { not: 'archived' },
  shares: { some: { granteeUserId: input.userId } },
  space: { is: input.teamId
    ? knowledgeSpaceInTeamWhere(input.teamId)
    : input.currentAuthority
      ? { OR: input.currentAuthority.localTeamIds.map(knowledgeSpaceInTeamWhere) }
      : knowledgeSpaceInTeamWhere(NO_SELECTED_TEAM_ID) },
})
