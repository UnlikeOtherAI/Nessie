import type { Prisma } from '@prisma/client'
import type { UserAlertVisibilityInput } from './user-alert-authority.js'
import { NO_SELECTED_TEAM_ID } from './team-scope.js'

/** Billing attention retains its captured team; nonfinancial Ask notices belong to the organisation. */
export const billingAlertVisibility = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput[] => [
  {
    kind: 'billing_attention',
    billingTeamId: input.teamId ?? NO_SELECTED_TEAM_ID,
    billingTeam: { is: {
      ...(input.currentAuthority ? { id: input.teamId } : { members: { some: { userId: input.userId } } }),
      project: { is: { organizationId: input.organizationId } },
    } },
  },
  {
    kind: 'billing_funding_request',
    ...(input.currentAuthority?.billingManager ? {} : { id: { in: [] } }),
  },
]
