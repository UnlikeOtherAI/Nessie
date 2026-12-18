import type { PrismaClient } from '@prisma/client'
import type { GuestReach } from '@nessie/db'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { UoaRosterIdentityError, type LivePersonDisplayResolver, type TicketPersonNames } from '@nessie/team-admin'

/** Names are projected once per exact-team response page; no identity fields are persisted. */
export const organizationPersonNames = (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; uoaIdentity: UoaSessionIdentity | undefined; reach?: GuestReach },
  displays: LivePersonDisplayResolver | undefined,
): TicketPersonNames => async (userIds) => {
  if (!userIds.length) return new Map()
  if (!displays) throw new UoaRosterIdentityError('The application identity display reader is unavailable.')
  // A project guest's names come from their projects' team, read as Nessie (`asProduct`).
  const people = await displays.resolve(prisma, { organizationId: input.organizationId,
    teamId: input.reach?.teamId ?? input.teamId, identity: input.uoaIdentity, userIds,
    ...(input.reach ? { asProduct: true } : {}) })
  return new Map(people.map(person => [person.userId, person.displayName]))
}
