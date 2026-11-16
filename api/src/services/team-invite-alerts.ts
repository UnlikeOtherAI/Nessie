import type { Prisma, PrismaClient } from '@prisma/client'
import { queueUserAlertDelivery } from '@nessie/runtime'

import type { UoaPendingTeamInvite } from './uoa-team-directory.js'

const inviteEventKey = (inviteId: string): string =>
  `team-invite:${inviteId}`

const inviteMetadata = (
  invite: UoaPendingTeamInvite,
): Prisma.InputJsonObject => ({
  inviteId: invite.inviteId,
  organizationId: invite.organizationId,
  teamId: invite.teamId,

})

/**
 * Reconcile the caller's durable invite attention against one verified UOA
 * directory response. Rows move to the current session organisation so the
 * bell the person is looking at owns the action. Vanished invites are deleted,
 * not marked read: UOA owns this data and Nessie must not retain a stale copy.
 *
 * `organizationId` is deliberately the recipient's CURRENT local organisation
 * and never the invitation's own. An invitation can arrive from an
 * organisation the recipient does not belong to yet — that is the ordinary
 * cross-organisation case — and `visibleUserAlertWhere` requires an active
 * membership of the row's organisation, so filing it under the inviting
 * organisation would create a row nobody could ever see. The invitation's own
 * organisation travels in the metadata (`organizationId`) and is
 * what the switcher, bell and `/alerts` name on the row; acceptance posts that
 * organisation to `/api/team/invitations/:inviteId/accept`, which never reads
 * the session's active organisation.
 *
 * This is product-owned attention state containing stable references only.
 * Names, inviter identity, invitation status and expiry are read live from UOA
 * by invitation-alert-display; this row cannot authorize or describe an invite.
 */
export const syncTeamInviteAlerts = async (
  prisma: PrismaClient,
  input: {
    userId: string
    organizationId: string
    pendingInvites: UoaPendingTeamInvite[]
  },
): Promise<void> => {
  const eventKeys = input.pendingInvites.map((invite) => inviteEventKey(invite.inviteId))

  await prisma.$transaction(async (transaction) => {
    for (const invite of input.pendingInvites) {
      const eventKey = inviteEventKey(invite.inviteId)
      const alert = await transaction.userAlert.upsert({
        where: {
          userId_eventKey: { userId: input.userId, eventKey },
        },
        create: {
          actorAgentId: null,
          actorUserId: null,
          eventKey,
          kind: 'team_invitation',
          metadata: inviteMetadata(invite),
          organizationId: input.organizationId,
          userId: input.userId,
        },
        update: {
          actorAgentId: null,
          actorUserId: null,
          kind: 'team_invitation',
          metadata: inviteMetadata(invite),
          organizationId: input.organizationId,
        },
        select: { id: true },
      })
      // Every reconciliation upserts; only a row seen for the first time is
      // delivered (the delivery key is kept for good).
      await queueUserAlertDelivery(transaction, [alert])
    }

    await transaction.userAlert.deleteMany({
      where: {
        kind: 'team_invitation',
        userId: input.userId,
        ...(eventKeys.length > 0 ? { eventKey: { notIn: eventKeys } } : {}),
      },
    })
  })
}
