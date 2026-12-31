import type { Prisma } from '@prisma/client'
import type { UserAlertVisibilityInput } from './user-alert-authority.js'

/**
 * An email that came back or did not leave
 * (docs/standards/connected-mailboxes/delivery.md): its sender's alone. It is
 * news of something they did, so it lasts as long as the account does: a team's
 * mailbox in that team, a person's own mailbox while it is still theirs, and
 * their Google or Microsoft account in the team they connected it in.
 */
export const mailDeliveryAlertVisibility = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput => ({
  kind: 'mail_delivery',
  OR: [
    { mailboxConnection: { is: {
      organizationId: input.organizationId,
      OR: [{ ownerUserId: input.userId }, input.teamId ? { teamId: input.teamId } : { teamId: { not: null } }],
    } } },
    { commsConnection: { is: {
      organizationId: input.organizationId, ownerUserId: input.userId,
      ...(input.teamId ? { teamId: input.teamId } : {}),
    } } },
  ],
})
