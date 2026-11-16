import type { AgentRecord, AuthorizedActionContext } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import type { RouteDeps } from '../routes/types.js'

/** Project an already-authorized index page; identity display never grants access. */
export const hydrateAgentOwnerNames = async <T extends Pick<AgentRecord, 'owner'>>(
  deps: Pick<RouteDeps, 'prisma' | 'personDisplays'>, actor: AuthorizedActionContext, rows: T[],
  page = false,
): Promise<T[]> => {
  const userIds = [...new Set(rows.flatMap(row => row.owner ? [row.owner.userId] : []))]
  if (!userIds.length) return rows
  const input = { organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
    identity: actor.actionContext.uoaIdentity, userIds }
  const people = page && deps.personDisplays.resolvePage
    ? await deps.personDisplays.resolvePage(deps.prisma, input) : await deps.personDisplays.resolve(deps.prisma, input)
  const byUserId = new Map(people.map(person => [person.userId, person]))
  return rows.map(row => {
    if (!row.owner) return row
    const person = byUserId.get(row.owner.userId)
    // Rebuild the owner projection: an absent canonical name cannot expose a stored mirror.
    return { ...row, owner: { userId: row.owner.userId,
      ownerState: row.owner.ownerState,
      avatarSource: person?.subject ? 'uoa' as const
        : person?.avatarAttachmentId ? 'attachment' as const : 'none' as const,
      ...(person?.displayName ? { displayName: person.displayName } : {}),
      ...(person?.subject === null && person.avatarAttachmentId
        ? { avatarAttachmentId: person.avatarAttachmentId } : {}),
    } }
  })
}
