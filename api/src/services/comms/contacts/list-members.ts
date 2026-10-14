import type { AuthorizedActionContext, CommsContactListResponse, CommsContactListRow } from '@nessie/schemas'

import { contactListNotFound, loadVisibleContactList } from '../contact-lists/service.js'
import type { CommsConversationScope } from '../conversation-query.js'
import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import type { ContactServiceDeps } from './deps.js'
import { contactRecordKey } from './record-reader.js'
import { loadContactSummaries } from './read.js'

/**
 * A contact list's members, newest first, as the Contacts table shows them
 * (docs/standards/comms-contact-lists.md). A member is a CRM record: each is
 * read live as the caller, shown as its contact where one is linked — the same
 * join a lifecycle stage makes — and kept as a row even when this reader
 * cannot be shown it, so the list's count and its rows agree and the row can
 * still be taken out. Names live in the CRM, so a list is not searched here.
 */
export const listContactListRows = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  input: { listId: string; offset: number; limit: number; cursorAt: (offset: number) => string },
): Promise<CommsContactListResponse> => {
  const list = await loadVisibleContactList(deps.prisma, scope, input.listId)
  if (!list) throw contactListNotFound()
  const authority = (await listVisibleCustomerAuthorities(deps.prisma, actor)).find((row) => row.teamId === list.teamId)
  // Without a CRM there is nobody a member could be.
  if (!authority) return { rows: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 } }
  const where = { listId: list.id, authorityId: authority.id }
  const [members, total] = await Promise.all([
    deps.prisma.commsContactListMember.findMany({
      where, orderBy: [{ addedAt: 'desc' }, { id: 'asc' }], skip: input.offset, take: input.limit,
      select: { providerRecordId: true },
    }),
    deps.prisma.commsContactListMember.count({ where }),
  ])
  const recordIds = members.map((member) => member.providerRecordId)
  const [reads, links] = await Promise.all([
    deps.records.read(actor, authority, recordIds),
    recordIds.length === 0 ? [] : deps.prisma.commsContactRecordLink.findMany({
      where: {
        authorityId: authority.id, revokedAt: null, providerRecordId: { in: recordIds },
        contact: { mergedIntoId: null },
      },
      select: { contactId: true, providerRecordId: true },
    }),
  ])
  const contactByRecord = new Map(links.map((link) => [link.providerRecordId, link.contactId]))
  const contactIds = [...new Set(contactByRecord.values())]
  const summaries = await loadContactSummaries(deps, actor, contactIds.length === 0 ? []
    : await deps.prisma.commsContact.findMany({ where: { id: { in: contactIds } } }), scope)
  const rows: CommsContactListRow[] = recordIds.map((recordId) => {
    const contactId = contactByRecord.get(recordId)
    const summary = contactId ? summaries.get(contactId) : undefined
    if (summary) return { ...summary, kind: 'contact' as const }
    const key = contactRecordKey(authority, recordId)
    const seed = `${key.provider}:${key.teamId}:${key.recordId}`
    const read = reads.get(recordId)
    return read?.status === 'ready'
      ? { kind: 'record' as const, record: read.record, seed }
      : { kind: 'missing' as const, key, seed, status: read?.status === 'restricted' ? 'restricted' as const : 'unavailable' as const }
  })
  const end = input.offset + members.length
  return {
    rows,
    meta: {
      hasMore: end < total,
      nextCursor: end < total ? input.cursorAt(end) : null,
      prevCursor: input.offset > 0 ? input.cursorAt(Math.max(0, input.offset - input.limit)) : null,
      total,
    },
  }
}
