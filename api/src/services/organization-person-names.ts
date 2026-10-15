import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { HistoricalPeopleReadError, readOrganizationPeople,
  type HistoricalPeopleDeps, type TicketPersonNames } from '@nessie/team-admin'

/** Stable product references, original viewer proof and transient historical display only. */
export const organizationPersonNames = (
  prisma: PrismaClient,
  input: { organizationId: string; viewerUserId: string | null; uoaIdentity: UoaSessionIdentity | undefined;
    presentation?: 'read' | 'committed' },
  deps: HistoricalPeopleDeps = {},
): TicketPersonNames => async (userIds) => {
  const ids = [...new Set(userIds)]
  try {
    const people = await readOrganizationPeople(prisma, input.organizationId, ids,
      { organizationId: input.organizationId, userId: input.viewerUserId ?? undefined, uoaIdentity: input.uoaIdentity },
      deps, input.presentation !== 'committed')
    return new Map(ids.map((id) => [id, people.get(id)?.displayName ?? null]))
  } catch (error) {
    if (input.presentation !== 'committed'
      || error instanceof HistoricalPeopleReadError && error.statusCode === 403) throw error
    console.warn('Committed ticket person presentation unavailable', {
      errorType: error instanceof Error ? error.constructor.name : 'unknown',
    })
    return new Map(ids.map((id) => [id, null]))
  }
}
