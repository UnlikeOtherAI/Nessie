import type { Prisma, PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, withoutTeamAuthority, withTeamAuthority } from '@nessie/runtime'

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
 * directory response. Every alert remains private to its original selected
 * Team and human. Only stable invitation references persist; labels and
 * invitation details come from the live UOA directory when the bell is read.
 * Vanished invites are deleted only in this same original Team.
 *
 * `organizationId` is deliberately the recipient's CURRENT local organisation
 * and never the invitation's own. An invitation can arrive from an
 * organisation the recipient does not belong to yet — that is the ordinary
 * cross-organisation case — and `visibleUserAlertWhere` requires an active
 * membership of the row's organisation, so filing it under the inviting
 * organisation would create a row nobody could ever see. The invitation's own
 * organisation travels as its stable reference in metadata; the bell resolves
 * its live label through UOA. Acceptance posts that
 * organisation to `/api/team/invitations/:inviteId/accept`, which never reads
 * the session's active organisation.
 *
 * The row is product attention, not an invitation mirror or authority. UOA
 * still accepts or declines the referenced invitation and owns all its data.
 */
export const syncTeamInviteAlerts = async (
  prisma: PrismaClient,
  input: {
    userId: string
    organizationId: string
    pendingInvites: UoaPendingTeamInvite[]
  },
): Promise<void> => {
  const original = await freshTeamAuthority()
  const scope = original.scope
  if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
    || scope.organizationId !== input.organizationId || scope.principalId !== input.userId
    || !original.uoaIdentity) {
    throw new TeamScopeError('The original invitation recipient is required.')
  }
  const eventKeys = input.pendingInvites.map((invite) => inviteEventKey(invite.inviteId))

  await withoutTeamAuthority(() => withTeamAuthority(original, async () => prisma.$transaction(async (transaction) => {
    for (const invite of input.pendingInvites) {
      const eventKey = inviteEventKey(invite.inviteId)
      await transaction.userAlert.upsert({
        where: {
          organizationId_teamId_userId_eventKey: {
            organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.principalId, eventKey,
          },
        },
        create: {
          actorAgentId: null,
          actorUserId: null,
          eventKey,
          kind: 'team_invitation',
          metadata: inviteMetadata(invite),
          organizationId: scope.organizationId,
          teamId: scope.teamId,
          userId: scope.principalId,
        },
        update: {
          actorAgentId: null,
          actorUserId: null,
          kind: 'team_invitation',
          metadata: inviteMetadata(invite),
        },
      })
    }

    await transaction.userAlert.deleteMany({
      where: {
        kind: 'team_invitation',
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        userId: scope.principalId,
        ...(eventKeys.length > 0 ? { eventKey: { notIn: eventKeys } } : {}),
      },
    })
    await freshTeamAuthority()
  })))
  await freshTeamAuthority()
}
