import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { UoaRosterIdentityError, type LivePersonDisplayResolver, type TicketPersonNames } from '@nessie/team-admin'
import { requestAdmissionFactsOf } from './request-admission-cache.js'

/** Names are projected once per exact-team response page; no identity fields are persisted. */
export const organizationPersonNames = (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string
    uoaIdentity: UoaSessionIdentity | undefined
    sourceActor?: AuthorizedActionContext
  },
  displays: LivePersonDisplayResolver | undefined,
): TicketPersonNames => async (userIds) => {
  if (!userIds.length) return new Map()
  if (!displays) throw new UoaRosterIdentityError('The application identity display reader is unavailable.')
  const admitted = requestAdmissionFactsOf(input.sourceActor)
  const externalOrgId = admitted && admitted.organizationId === input.organizationId
    ? admitted.externalOrgId
    : undefined
  const people = await displays.resolve(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    identity: input.uoaIdentity,
    userIds,
    ...(externalOrgId !== undefined ? { externalOrgId } : {}),
  })
  return new Map(people.map(person => [person.userId, person.displayName]))
}

/**
 * Reads the names a page is known to need in one go, beside its other reads. Anybody asked for
 * later who was not in it, such as the owner of somebody's private agent, is read then.
 */
export const preloadPersonNames = async (
  read: TicketPersonNames,
  userIds: readonly string[],
): Promise<TicketPersonNames> => {
  const known = new Set(userIds)
  const names = await read([...known])
  return async (wanted) => {
    const others = [...new Set(wanted)].filter((id) => !known.has(id))
    return others.length ? new Map([...names, ...await read(others)]) : names
  }
}
