import type { Prisma } from '@prisma/client'
import type { UserAlertVisibilityInput } from './user-alert-authority.js'

/**
 * An agent whose AI model stopped answering
 * (docs/standards/capability-health-alerts.md → "An agent's AI model"): its
 * owner's alone, while they still own it and it still fails. The next run that
 * ends well clears the reason, so the row stops surfacing with nothing to delete.
 */
export const agentModelHealthAlertVisibility = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput => ({
  kind: 'agent_model_health',
  actorAgent: {
    is: {
      organizationId: input.organizationId,
      ownerUserId: input.userId,
      deletedAt: null,
      modelHealthReason: { not: null },
    },
  },
})
