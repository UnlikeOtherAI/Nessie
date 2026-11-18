import type { PrismaClient } from '@prisma/client'
import type { TeamInterface } from '@nessie/schemas'
import { readTeamInterface, readTeamInterfaces } from '@nessie/team-admin'

/**
 * Two apps, one sign-in (docs/standards/team-hosts.md, "Two apps, one
 * sign-in"): a device or browser registered through Nessie Family receives
 * push only for families, and one registered through Nessie only for work
 * teams. Each registration records the app of the session that made it
 * (`app_interface`); this is the app a push belongs to, which the send keeps
 * to (`push-delivery-core.ts`).
 *
 * The app of a push is its team's interface. A push with no team (an
 * organisation's own notice) belongs to the organisation's teams' app: a
 * family is an organisation whose teams are all families. Without a family
 * address (`NESSIE_FAMILY_ORIGIN`, validated where the API starts) there is
 * one app and every registration receives every push, as before: `null`.
 */
export const pushAppInterface = async (
  prisma: Pick<PrismaClient, 'scopedSetting' | 'team'>,
  input: { organizationId: string; teamId?: string | null },
): Promise<TeamInterface | null> => {
  if (!process.env.NESSIE_FAMILY_ORIGIN?.trim()) return null
  if (input.teamId) return readTeamInterface(prisma, input.teamId)
  const teams = await prisma.team.findMany({
    where: { project: { organizationId: input.organizationId }, systemManaged: false },
    select: { id: true },
  })
  const interfaces = await readTeamInterfaces(prisma, teams.map((team) => team.id))
  return teams.length > 0 && teams.every((team) => interfaces.get(team.id) === 'family') ? 'family' : 'work'
}
