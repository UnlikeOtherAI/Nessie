import type { PrismaClient } from '@prisma/client'
import { resolveOrganizationHomeTeamId } from '@nessie/db'

import { DEFAULT_BOOTSTRAP_RECORD_IDS } from '../db/bootstrap.js'

export type LocalSessionScope = {
  organizationId: string
  projectId: string
  /** The organisation role a session minted with no explicit roles carries. */
  role: string
  teamId: string
  /** `User.tokenVersion`, the revocation generation a new token is stamped with. */
  tokenVersion: number
}

/**
 * Where a session without an identity-provider team lands: the person's first
 * organisation, project and team membership, oldest first. A local (no-IdP)
 * login and every refresh of one read it — a local refresh family records no
 * team — so anything that has to say which team such a session is on (the
 * public landing, the account switcher) asks here instead of re-deriving it.
 */
export const loadLocalSessionScope = async (
  prisma: Pick<PrismaClient, 'team' | 'user'>,
  userId: string,
): Promise<LocalSessionScope> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      tokenVersion: true,
      organizationMembers: {
        orderBy: { createdAt: 'asc' },
        select: { organizationId: true, role: true },
      },
      projectMembers: {
        orderBy: { createdAt: 'asc' },
        select: { projectId: true },
      },
      teamMembers: {
        orderBy: { createdAt: 'asc' },
        select: { teamId: true },
      },
    },
  })
  const organizationId = user?.organizationMembers[0]?.organizationId
    ?? DEFAULT_BOOTSTRAP_RECORD_IDS.organizationId
  // A person in no team yet stands in a real team of their organisation (its
  // home team), never an id that names no team.
  const teamId = user?.teamMembers[0]?.teamId
    ?? await resolveOrganizationHomeTeamId(prisma, organizationId)
    ?? DEFAULT_BOOTSTRAP_RECORD_IDS.teamId
  return {
    organizationId,
    projectId: user?.projectMembers[0]?.projectId
      ?? DEFAULT_BOOTSTRAP_RECORD_IDS.projectId,
    role: user?.organizationMembers[0]?.role ?? 'member',
    teamId,
    tokenVersion: user?.tokenVersion ?? 0,
  }
}
