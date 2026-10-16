import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { listLiveTeamPeopleWithNames, type TicketPersonNames } from '@nessie/team-admin'

/** Current selected-team names, joined through stable subject references. Nothing is persisted. */
export const teamPersonNames = (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string; uoaIdentity: UoaSessionIdentity | undefined },
  readPeople: typeof listLiveTeamPeopleWithNames = listLiveTeamPeopleWithNames,
): TicketPersonNames => async (userIds) => {
  const ids = [...new Set(userIds)]
  if (!ids.length) return new Map()
  const requested = new Set(ids)
  const people = await readPeople(prisma, input)
  return new Map(people.flatMap((person) => person.displayName && requested.has(person.userId)
    ? [[person.userId, person.displayName] as const] : []))
}
