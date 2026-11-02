import type { PrismaClient } from '@prisma/client'
import { enterOrganizationWideTeam } from '@nessie/team-admin'
import type { UoaSessionIdentity } from '@nessie/schemas'

import {
  readEnteredOrganizationWideTeam,
  rememberEnteredOrganizationWideTeam,
} from './auth-session-registry.js'

export type EnteredOrganizationWideTeam = {
  organizationId: string
  projectId: string
  role: string
  teamId: string
}

/** Re-enter a remembered organisation-wide team only on an unbound installation.
 * Bound sessions refresh through UOA's exact selected-team admission instead;
 * any marker retained from a local installation is forgotten without mutation.
 */
export const resolveEnteredOrganizationWideTeam = async (
  prisma: PrismaClient,
  input: {
    /** The organisation a UOA session's credential is in; null for a local session. */
    organizationId: string | null
    sessionId: string
    userId: string
    identity?: UoaSessionIdentity
  },
): Promise<EnteredOrganizationWideTeam | null> => {
  const teamId = await readEnteredOrganizationWideTeam(prisma, input.sessionId)
  if (!teamId) return null
  const forget = async (): Promise<null> => {
    await rememberEnteredOrganizationWideTeam(prisma, { sessionId: input.sessionId, teamId: null })
    return null
  }
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { externalOrgId: true, externalTeamId: true,
      project: { select: { organizationId: true, organization: { select: { externalOrgId: true } } } } },
  })
  const organizationId = team?.project.organizationId
  if (!organizationId || (input.organizationId !== null && organizationId !== input.organizationId)) {
    return forget()
  }
  // Organisation-wide projections exist only in an install with no UOA IdP.
  // A previous local session can retain this marker across a reviewed cutover;
  // discard the marker instead of recreating membership in a bound tenant.
  if (input.organizationId !== null || team?.externalOrgId || team?.externalTeamId
    || team?.project.organization.externalOrgId) return forget()
  const entered = await enterOrganizationWideTeam(prisma, {
    organizationId,
    teamId,
    userId: input.userId,
  })
  const member = entered
    ? await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId: input.userId } },
        select: { role: true },
      })
    : null
  if (!entered || !member?.role) return forget()
  return { organizationId, projectId: entered.projectId, role: member.role, teamId: entered.teamId }
}
