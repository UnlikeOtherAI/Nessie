import type { Prisma } from '@prisma/client'
import type { UserAlertVisibilityInput } from './user-alert-authority.js'
import { NO_SELECTED_TEAM_ID } from './team-scope.js'

/** Customer billing alerts belong to the exact selected team. */
export const billingAlertVisibilityWhere = (
  input: UserAlertVisibilityInput,
): Prisma.UserAlertWhereInput => ({
  kind: { in: ['billing_attention', 'billing_funding_request'] },
  billingTeamId: input.teamId ?? NO_SELECTED_TEAM_ID,
  billingTeam: {
    is: {
      ...(input.currentAuthority
        ? {
            externalOrgId: { not: null },
            externalTeamId: input.currentAuthority.selectedExternalTeamId,
          }
        : { members: { some: { userId: input.userId } } }),
      project: { is: { organizationId: input.organizationId,
        organization: { is: { externalOrgId: input.currentAuthority ? { not: null } : null } } } },
    },
  },
})
