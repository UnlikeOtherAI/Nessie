import type { AuthorizedActionContext } from '@nessie/schemas'
import type { CallRecord } from '../contracts/team.js'
import type { RouteDeps } from '../routes/types.js'

/** Prepare response-only names before a mutation; an outage must not follow a committed action. */
export const prepareCallPeople = async (
  deps: Pick<RouteDeps, 'prisma' | 'personDisplays'>, actor: AuthorizedActionContext, userIds: string[],
): Promise<(call: CallRecord) => CallRecord> => {
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (!teamId) throw new Error('Call display requires a selected team')
  const people = await deps.personDisplays.resolve(deps.prisma, { organizationId: actor.tenant.organizationId,
    teamId, identity: actor.actionContext.uoaIdentity, userIds: [...new Set(userIds)] })
  const names = new Map(people.map(person => [person.userId, person.displayName]))
  return call => ({ ...call, startedByDisplayName: names.get(call.startedById) ?? null,
    invites: call.invites.map(invite => ({ ...invite, displayName: names.get(invite.userId) ?? null })),
    participants: call.participants.map(person => ({ ...person, displayName: names.get(person.userId) ?? null })),
  })
}

export const callPersonIds = (call: CallRecord): string[] => [call.startedById,
  ...call.invites.map(invite => invite.userId), ...call.participants.map(person => person.userId)]
