import {
  listExecutorSessionShares, readExecutorSharingPeople, type PreparedExecutorSharingPeople,
} from '@nessie/executor-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import { prepareExecutorAssignmentPeople } from '../services/executor-assignment-people.js'
import type { RouteDeps } from './types.js'

type Session = { executorId: string; sessionId: string }

/** Preserve the email doorway while admitting only a current exact-team UOA recipient. */
export const prepareExecutorSessionRecipient = async (
  deps: RouteDeps, actor: AuthorizedActionContext, input: Session, email: string,
): Promise<{ change: { email: string } | { userId: string }; prepared: PreparedExecutorSharingPeople | undefined }> => {
  // Verify session ownership before resolving or disclosing any share identities.
  await listExecutorSessionShares(deps.prisma, actor, input)
  if (!actor.actionContext.uoaIdentity) return { change: { email }, prepared: undefined }
  if (!actor.tenant.teamId) throw new UoaRosterIdentityError('Choose a team to read its people.')
  const prepared = await prepareExecutorAssignmentPeople(deps, actor)
  const people = readExecutorSharingPeople(prepared, actor)
  const matches = people.filter(person => person.email?.trim().toLowerCase() === email.trim().toLowerCase())
  const userId = matches.length === 1 ? matches[0]!.userId : ''
  // Ambiguous or missing addresses never choose another identity by a local mirror.
  return { change: { userId }, prepared }
}

/** Display hydration follows session admission; no UOA profile is read from User. */
export const readExecutorSessionShares = async (
  deps: Pick<RouteDeps, 'prisma' | 'personDisplays'>, actor: AuthorizedActionContext, input: Session,
) => {
  const shares = await listExecutorSessionShares(deps.prisma, actor, input)
  if (!actor.actionContext.uoaIdentity || !shares.length) return shares
  if (!actor.tenant.teamId) throw new UoaRosterIdentityError('Choose a team to read its people.')
  const people = await deps.personDisplays.resolve(deps.prisma, {
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
    userIds: shares.map(share => share.userId), identity: actor.actionContext.uoaIdentity,
  })
  const byId = new Map(people.map(person => [person.userId, person]))
  return shares.map(share => ({ userId: share.userId,
    displayName: byId.get(share.userId)?.displayName ?? null, email: byId.get(share.userId)?.email ?? '',
  }))
}
