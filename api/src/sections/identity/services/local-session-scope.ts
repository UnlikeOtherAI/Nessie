import type { PrismaClient } from '@prisma/client'

import { DEFAULT_BOOTSTRAP_RECORD_IDS } from '../../../platform/auth-session.js'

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
  prisma: Pick<PrismaClient, 'user'>,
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
  return {
    organizationId: user?.organizationMembers[0]?.organizationId
      ?? DEFAULT_BOOTSTRAP_RECORD_IDS.organizationId,
    projectId: user?.projectMembers[0]?.projectId
      ?? DEFAULT_BOOTSTRAP_RECORD_IDS.projectId,
    role: user?.organizationMembers[0]?.role ?? 'member',
    teamId: user?.teamMembers[0]?.teamId
      ?? DEFAULT_BOOTSTRAP_RECORD_IDS.teamId,
    tokenVersion: user?.tokenVersion ?? 0,
  }
}
