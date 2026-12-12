import { Prisma, type CommsContactList as ListRow, type PrismaClient } from '@prisma/client'
import { COMMS_CONTACT_LIST_LIMITS, type AuthorizedActionContext, type CommsContactList } from '@nessie/schemas'
import { addContactListMembers } from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import type { CommsConversationScope } from '../conversation-query.js'
import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import type { ContactServiceDeps } from '../contacts/deps.js'
import { ContactActionError } from '../contacts/errors.js'

/**
 * Contact lists (docs/standards/comms-contact-lists.md). A list is its team's:
 * every live member of the team reads and changes it, and nobody outside the
 * team can name it — a list of another team answers as a missing one, to an
 * organisation owner too. The scope every function takes is the caller's
 * Clients scope, already resolved from their live membership.
 */

export const contactListNotFound = (): ContactActionError =>
  new ContactActionError(404, 'CONTACT_LIST_NOT_FOUND', 'Contact list not found')
const nameTaken = (): ContactActionError =>
  new ContactActionError(409, 'CONTACT_LIST_NAME_TAKEN', 'This team already has a list with that name')

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

/** Members under each team's current CRM: ids of a CRM the team has left answer nobody. */
const countMembers = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, lists: ListRow[],
): Promise<Map<string, number>> => {
  if (lists.length === 0) return new Map()
  const authorities = new Map((await listVisibleCustomerAuthorities(prisma, actor)).map((row) => [row.teamId, row.id]))
  const grouped = await prisma.commsContactListMember.groupBy({
    by: ['listId', 'authorityId'], where: { listId: { in: lists.map((list) => list.id) } }, _count: { _all: true },
  })
  const teamOf = new Map(lists.map((list) => [list.id, list.teamId]))
  return new Map(grouped.filter((row) => authorities.get(teamOf.get(row.listId) ?? '') === row.authorityId)
    .map((row) => [row.listId, row._count._all]))
}

const view = (list: ListRow, count: number): CommsContactList => ({
  id: list.id, name: list.name, count, consentRequired: list.consentRequired, createdAt: list.createdAt.toISOString(),
})

export const loadVisibleContactList = (
  prisma: PrismaClient, scope: CommsConversationScope, id: string,
): Promise<ListRow | null> => scope.teamIds.length === 0 ? Promise.resolve(null) : prisma.commsContactList.findFirst({
  where: { id, organizationId: scope.organizationId, teamId: { in: scope.teamIds } },
})

const requireList = async (prisma: PrismaClient, scope: CommsConversationScope, id: string): Promise<ListRow> => {
  const list = await loadVisibleContactList(prisma, scope, id)
  if (!list) throw contactListNotFound()
  return list
}

export const listContactLists = async (
  deps: ContactServiceDeps, actor: AuthorizedActionContext, scope: CommsConversationScope,
): Promise<CommsContactList[]> => {
  if (scope.teamIds.length === 0) return []
  const lists = await deps.prisma.commsContactList.findMany({
    where: { organizationId: scope.organizationId, teamId: { in: scope.teamIds } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: COMMS_CONTACT_LIST_LIMITS.listsPerTeam,
  })
  const counts = await countMembers(deps.prisma, actor, lists)
  return lists.map((list) => view(list, counts.get(list.id) ?? 0))
}

const describe = async (
  deps: ContactServiceDeps, actor: AuthorizedActionContext, list: ListRow,
): Promise<CommsContactList> =>
  view(list, (await countMembers(deps.prisma, actor, [list])).get(list.id) ?? 0)

/** The same presenter as the list, restricted to the changed row. */
export const readContactList = async (
  deps: ContactServiceDeps, actor: AuthorizedActionContext, scope: CommsConversationScope, id: string,
): Promise<CommsContactList> => describe(deps, actor, await requireList(deps.prisma, scope, id))

/** The list goes to the team the person is in; a second list of a name is refused, letter case aside. */
export const createContactList = async (
  deps: ContactServiceDeps, actor: AuthorizedActionContext, scope: CommsConversationScope, name: string,
): Promise<CommsContactList> => {
  const teamId = scope.teamIds[0]
  if (!teamId) throw new ContactActionError(404, 'NOT_FOUND', 'Team not found')
  if (await deps.prisma.commsContactList.count({ where: { organizationId: scope.organizationId, teamId } })
    >= COMMS_CONTACT_LIST_LIMITS.listsPerTeam) {
    throw new ContactActionError(409, 'CONTACT_LIST_LIMIT', 'This team has as many lists as it can keep')
  }
  let list: ListRow
  try {
    list = await deps.prisma.commsContactList.create({
      data: { organizationId: scope.organizationId, teamId, name, createdByUserId: actor.actor.actorId },
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken()
    throw error
  }
  await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'comms.contact_list.created',
    resourceType: 'comms_contact_list', resourceId: list.id, outcome: 'success', metadata: { teamId } })
  return view(list, 0)
}

export const renameContactList = async (
  deps: ContactServiceDeps, actor: AuthorizedActionContext, scope: CommsConversationScope, id: string, name: string,
): Promise<CommsContactList> => {
  const list = await requireList(deps.prisma, scope, id)
  let renamed: ListRow
  try {
    renamed = await deps.prisma.commsContactList.update({ where: { id: list.id }, data: { name } })
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken()
    throw error
  }
  await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'comms.contact_list.renamed',
    resourceType: 'comms_contact_list', resourceId: list.id, outcome: 'success', metadata: { teamId: list.teamId } })
  return describe(deps, actor, renamed)
}

/** The list and its membership go; the people stay in the CRM, untouched. */
export const deleteContactList = async (
  deps: ContactServiceDeps, actor: AuthorizedActionContext, scope: CommsConversationScope, id: string,
): Promise<void> => {
  const list = await requireList(deps.prisma, scope, id)
  await deps.prisma.commsContactList.delete({ where: { id: list.id } })
  await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'comms.contact_list.deleted',
    resourceType: 'comms_contact_list', resourceId: list.id, outcome: 'success', metadata: { teamId: list.teamId } })
}

/**
 * Adds records the person can read in the team's CRM. An id they cannot be
 * shown is left out rather than trusted: a list never becomes a way to name a
 * record somebody could not otherwise reach.
 */
export const addContactListRecords = async (
  deps: ContactServiceDeps, actor: AuthorizedActionContext, scope: CommsConversationScope,
  id: string, recordIds: string[],
): Promise<{ changed: number; list: CommsContactList }> => {
  const list = await requireList(deps.prisma, scope, id)
  const authority = (await listVisibleCustomerAuthorities(deps.prisma, actor)).find((row) => row.teamId === list.teamId)
  if (!authority) throw new ContactActionError(404, 'CRM_SCOPE_NOT_FOUND', 'This team has no CRM')
  const reads = await deps.records.read(actor, authority, recordIds)
  const readable = recordIds.filter((recordId) => reads.get(recordId)?.status === 'ready')
  const changed = await addContactListMembers(deps.prisma, {
    listId: list.id, authorityId: authority.id, recordIds: readable, userId: actor.actor.actorId,
  })
  if (changed > 0) {
    await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'comms.contact_list.members_added',
      resourceType: 'comms_contact_list', resourceId: list.id, outcome: 'success',
      metadata: { teamId: list.teamId, added: changed } })
  }
  return { changed, list: await describe(deps, actor, list) }
}

/** Takes records out of the list, whichever CRM their ids were added under. */
export const removeContactListRecords = async (
  deps: ContactServiceDeps, actor: AuthorizedActionContext, scope: CommsConversationScope,
  id: string, recordIds: string[],
): Promise<{ changed: number; list: CommsContactList }> => {
  const list = await requireList(deps.prisma, scope, id)
  const removed = await deps.prisma.commsContactListMember.deleteMany({
    where: { listId: list.id, providerRecordId: { in: recordIds } },
  })
  if (removed.count > 0) {
    await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'comms.contact_list.members_removed',
      resourceType: 'comms_contact_list', resourceId: list.id, outcome: 'success',
      metadata: { teamId: list.teamId, removed: removed.count } })
  }
  return { changed: removed.count, list: await describe(deps, actor, list) }
}
