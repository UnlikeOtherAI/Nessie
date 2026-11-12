import type { Prisma, PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { prepareTeamMembershipSnapshot, consumeTeamMembershipSnapshot, TeamMembershipSnapshotError }
  from './team-membership-snapshot.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'

/** Existing canonical receipt, scoped to the original actor and the receiving project/team. */
export const prepareProjectRecipientAdmission = async (
  prisma: PrismaClient,
  input: { organizationId: string; projectId?: string | null; teamId?: string | null;
    actorContext?: AuthorizedActionContext },
  rosterTransport: Pick<UoaRosterDeps, 'fetchImpl' | 'resolveHost'> = {},
) => {
  const actor = input.actorContext
  const teamId = actor?.tenant.teamId ?? actor?.actionContext.teamId
  if (!actor || !teamId || actor.tenant.organizationId !== input.organizationId
    || !input.projectId && input.teamId && input.teamId !== teamId
    || input.projectId && await projectOwningTeamId(prisma, input.projectId) !== teamId) {
    throw new TeamMembershipSnapshotError('denied')
  }
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  const snapshot = organization.externalOrgId
    ? await prepareTeamMembershipSnapshot(prisma, actor, undefined, rosterTransport) : null
  const scope = { organizationId: input.organizationId, teamId }
  return {
    consume: async (tx: Prisma.TransactionClient): Promise<Set<string>> => {
      if (input.projectId && await projectOwningTeamId(tx, input.projectId) !== teamId) {
        throw new TeamMembershipSnapshotError('denied')
      }
      if (snapshot) {
        return new Set((await consumeTeamMembershipSnapshot(tx, snapshot, scope)).map(member => member.userId))
      }
      const current = await tx.organization.findUniqueOrThrow({ where: { id: input.organizationId },
        select: { externalOrgId: true } })
      if (current.externalOrgId) throw new TeamMembershipSnapshotError('denied')
      const members = await tx.teamMember.findMany({ where: { teamId,
        team: { project: { organizationId: input.organizationId } },
        user: { uoaSub: null, organizationMembers: { some: {
          organizationId: input.organizationId, deactivatedAt: null,
        } } } }, select: { userId: true } })
      return new Set(members.map(member => member.userId))
    },
  }
}
