import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { listLiveTeamPeopleWithNames, type LiveTeamPersonWithName } from '@nessie/team-admin'

/** Current people are looked up in the team that owns each Clients record. */
export const loadCommsTeamPeople = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: readonly string[],
  readPeople: typeof listLiveTeamPeopleWithNames = listLiveTeamPeopleWithNames,
): Promise<Map<string, Map<string, LiveTeamPersonWithName>>> => {
  const organizationId = actor.tenant.organizationId
  const identity = actor.actionContext.uoaIdentity
  const teams = await Promise.all([...new Set(teamIds)].map(async (teamId) => {
    const people = await readPeople(prisma, {
      organizationId,
      teamId,
      userId: actor.actor.actorId,
      ...(identity ? { uoaIdentity: identity } : {}),
    })
    return [teamId, new Map(people.map((person) => [person.userId, person]))] as const
  }))
  return new Map(teams)
}
