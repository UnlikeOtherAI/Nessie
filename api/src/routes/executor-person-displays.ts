import type { AuthorizedActionContext } from '@nessie/schemas'
import type { ExecutorRecord } from '../contracts/executors.js'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import type { RouteDeps } from './types.js'

/** Display projection after executor admission; never used to grant a product capability. */
export const readExecutorPersonNames = async (
  deps: Pick<RouteDeps, 'prisma' | 'personDisplays'>, actor: AuthorizedActionContext, userIds: readonly string[],
): Promise<ReadonlyMap<string, string | null>> => {
  if (!userIds.length) return new Map()
  if (!actor.tenant.teamId) throw new UoaRosterIdentityError('Choose a team to read its people.')
  const people = await deps.personDisplays.resolve(deps.prisma, {
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId, userIds,
    identity: actor.actionContext.uoaIdentity,
  })
  return new Map(people.map(person => [person.userId, person.displayName]))
}

export const hydrateExecutorOwners = async (
  deps: Pick<RouteDeps, 'prisma' | 'personDisplays'>, actor: AuthorizedActionContext, rows: ExecutorRecord[],
): Promise<ExecutorRecord[]> => {
  const ids = rows.flatMap(row => row.viewerAccess?.kind === 'person' ? [row.viewerAccess.owner.userId] : [])
  const names = await readExecutorPersonNames(deps, actor, ids)
  return rows.map(row => row.viewerAccess?.kind === 'person' ? { ...row, viewerAccess: {
    ...row.viewerAccess, owner: { ...row.viewerAccess.owner, name: names.get(row.viewerAccess.owner.userId) ?? null },
  } } : row)
}
