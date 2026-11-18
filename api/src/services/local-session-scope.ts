import type { PrismaClient } from '@prisma/client'
import { resolveOrganizationHomeTeamId } from '@nessie/db'
import type { TeamInterface } from '@nessie/schemas'
import { readTeamInterfaces } from '@nessie/team-admin'

import { appsArePartitioned } from '../lib/app-interface.js'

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
 *
 * Where a deployment keeps two apps, a session of one lands on the person's
 * first team of that app's interface; with none, on their first team as
 * before, which the session cannot use there, so it has no team in its app
 * (docs/standards/team-hosts.md, "Two apps, one sign-in").
 */
export const loadLocalSessionScope = async (
  prisma: Pick<PrismaClient, 'team' | 'user' | 'scopedSetting'>,
  userId: string,
  app?: TeamInterface,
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
        select: { teamId: true, team: { select: { projectId: true, project: { select: { organizationId: true } } } } },
      },
    },
  })
  const appTeam = app && appsArePartitioned() && user?.teamMembers.length
    ? await (async () => {
        const interfaces = await readTeamInterfaces(prisma, user.teamMembers.map((member) => member.teamId))
        return user.teamMembers.find((member) => interfaces.get(member.teamId) === app)
      })()
    : undefined
  const membership = appTeam
    ? user?.organizationMembers.find((member) => member.organizationId === appTeam.team.project.organizationId)
    : user?.organizationMembers[0]
  const organizationId = membership?.organizationId ?? DEFAULT_BOOTSTRAP_RECORD_IDS.organizationId
  // A person in no team yet stands in a real team of their organisation (its
  // home team), never an id that names no team.
  const teamId = appTeam?.teamId ?? user?.teamMembers[0]?.teamId
    ?? await resolveOrganizationHomeTeamId(prisma, organizationId)
    ?? DEFAULT_BOOTSTRAP_RECORD_IDS.teamId
  return {
    organizationId,
    projectId: appTeam?.team.projectId ?? user?.projectMembers[0]?.projectId
      ?? DEFAULT_BOOTSTRAP_RECORD_IDS.projectId,
    role: membership?.role ?? 'member',
    teamId,
    tokenVersion: user?.tokenVersion ?? 0,
  }
}
