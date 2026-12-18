import type { Prisma } from '@prisma/client'
import { approvalInTeamWhere, projectInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

/**
 * Which approvals an actor may see. An approval carries a free-text `reason`,
 * a `context` blob and the originating channel/task ids, so org scope alone
 * leaks private-channel activity — and the task ids it exposes are usable
 * against other endpoints. A named approver is a stricter disclosure boundary:
 * only that person may read the request, including its reason and context.
 * Unpinned approvals remain visible to owners and to their ordinary audience.
 */
export const approvalVisibilityWhere = (
  actorContext: AuthorizedActionContext,
): Prisma.ApprovalRequestWhereInput => {
  return approvalAudienceWhere(
    actorContext.actor.actorId,
    selectedTeamIdOf(actorContext.tenant),
    isAdminActor(actorContext),
  )
}

export const approvalAudienceWhere = (
  userId: string,
  teamId: string,
  admin: boolean,
): Prisma.ApprovalRequestWhereInput => {
  const ordinaryVisibility: Prisma.ApprovalRequestWhereInput =
    admin
      ? {}
      : {
          OR: [
            { requesterId: userId },
            {
              channel: {
                OR: [
                  { visibility: 'public' },
                  { members: { some: { userId } } },
                ],
              },
            },
          ],
        }
  return {
    AND: [
      // The team first, for every arm below and for an owner too: a request
      // raised in another team's channel is not listed or resolvable here.
      approvalInTeamWhere(teamId, userId),
      {
        OR: [
          { requiredApproverUserId: userId },
          { AND: [{ requiredApproverUserId: null }, ordinaryVisibility] },
        ],
      },
    ],
  }
}


/** Unbound legacy rows only belong to this MCP team if their project does. */
export const pairedApprovalWhere = (actor: AuthorizedActionContext): Prisma.ApprovalRequestWhereInput => {
  const teamId = selectedTeamIdOf(actor.tenant)
  return { AND: [
    approvalVisibilityWhere(actor),
    { OR: [
      { channelId: { not: null } },
      { teamId },
      { teamId: null, project: { is: projectInTeamWhere(teamId, teamViewerOf(actor)) } },
    ] },
  ] }
}
