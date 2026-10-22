import type { Prisma, PrismaClient } from '@prisma/client'
import { resolveDisclosureViewer, type BasisScopeRow, type DisclosureViewer } from '@nessie/runtime'
import { consumeTeamMembershipSnapshot, type PreparedTeamMembershipSnapshot } from './team-membership-snapshot.js'

/** Audience facts read as the actual sharer; this never authenticates as the recipient. */
export const resolveTeamMemberDisclosureViewer = async (
  db: PrismaClient | Prisma.TransactionClient, snapshot: PreparedTeamMembershipSnapshot,
  input: { organizationId: string; teamId: string; userId: string; requiredScopes?: readonly BasisScopeRow[] },
): Promise<DisclosureViewer> => {
  const member = (await consumeTeamMembershipSnapshot(db, snapshot, input))
    .find(candidate => candidate.userId === input.userId)
  if (!member) return { kind: 'denied' }
  return resolveDisclosureViewer(db, input.organizationId, input.userId, {
    teamId: input.teamId, requiredScopes: input.requiredScopes,
    liveEntitlements: { kind: 'uoa', organizationId: input.organizationId, userId: input.userId,
      organizationRole: member.role, teamIds: [input.teamId], teamRoles: {} },
  })
}
