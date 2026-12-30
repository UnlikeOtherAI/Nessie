import type { Prisma } from '@prisma/client'
import type { UserAlertVisibilityInput } from './user-alert-authority.js'

/**
 * An email that came back or did not leave
 * (docs/standards/connected-mailboxes/delivery.md): its sender's alone. It is
 * news of something they did, so it lasts as long as the mailbox does, for a
 * team's mailbox in that team and for a person's own while it is still theirs.
 */
export const mailDeliveryAlertVisibility = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput => ({
  kind: 'mail_delivery',
  mailboxConnection: { is: {
    organizationId: input.organizationId,
    OR: [{ ownerUserId: input.userId }, input.teamId ? { teamId: input.teamId } : { teamId: { not: null } }],
  } },
})
