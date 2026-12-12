import type { Prisma } from '@prisma/client'
import type { UserAlertVisibilityInput } from './user-alert-authority.js'

/**
 * A person's own mail or calendar connection that stopped working
 * (docs/standards/capability-health-alerts.md → "A person's mail and
 * calendar"): its owner's alone, while they still own it and the failure
 * still stands. Connecting it again, or allowing the calendar, stops the row
 * surfacing with nothing to delete; disconnecting or removing the account
 * hides it or cascades it away. A Google or Microsoft account belongs to the
 * team it was connected in; a mailbox connected by password is the person's
 * in the organisation.
 */
export const connectionHealthAlertVisibility = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput[] => [
  {
    kind: 'connection_health',
    commsConnection: {
      is: {
        organizationId: input.organizationId,
        ownerUserId: input.userId,
        status: { not: 'disconnected' },
        healthReason: { not: null },
        ...(input.teamId ? { teamId: input.teamId } : {}),
      },
    },
  },
  {
    kind: 'connection_health',
    mailboxConnection: {
      is: { organizationId: input.organizationId, ownerUserId: input.userId, status: 'needs_reauthorization' },
    },
  },
]
