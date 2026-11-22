import type { Prisma, PrismaClient } from '@prisma/client'
import type { CommsConversationSort } from '@nessie/schemas'
import { decodeCommsConversationCursor, encodeCommsConversationCursor,
  type CommsConversationCursor } from './conversation-query.js'

type Projection = {
  id: string; oldestNeedsReplyAt: Date | null; latestMessageAt: Date | null
  streams: Array<{ stream: { identityId: string | null; endpointId: string; endpoint: { provider: string } } }>
}
export type SenderListGroup = {
  id: string; anchorId: string; identityId: string | null; conversationIds: string[]; endpointIds: string[]
  oldestNeedsReplyAt: Date | null; latestMessageAt: Date | null
}
const dateCompare = (a: Date | null, b: Date | null, descending: boolean): number =>
  a === null ? b === null ? 0 : 1 : b === null ? -1 : (a.getTime() - b.getTime()) * (descending ? -1 : 1)

/** Project before paging. Reading only identities/timestamps avoids fetching mail bodies or
 * materializing a second conversation. The caller supplies the canonical entitlement/filter predicate. */
export const groupCommsSenders = (rows: readonly Projection[], sort: CommsConversationSort): SenderListGroup[] => {
  const groups = new Map<string, SenderListGroup>()
  for (const row of rows) {
    const first = row.streams[0]?.stream
    const identityId = first?.endpoint.provider === 'email' && first.identityId
      && row.streams.every(({ stream }) => stream.identityId === first.identityId) ? first.identityId : null
    const id = identityId ?? row.id
    let group = groups.get(id)
    if (!group) {
      group = { id, anchorId: row.id, identityId, conversationIds: [], endpointIds: [],
        oldestNeedsReplyAt: null, latestMessageAt: null }
      groups.set(id, group)
    }
    group.conversationIds.push(row.id)
    for (const { stream } of row.streams) {
      if (!group.endpointIds.includes(stream.endpointId)) group.endpointIds.push(stream.endpointId)
    }
    if (row.oldestNeedsReplyAt && (!group.oldestNeedsReplyAt || row.oldestNeedsReplyAt < group.oldestNeedsReplyAt)) {
      group.oldestNeedsReplyAt = row.oldestNeedsReplyAt
    }
    if (row.latestMessageAt && (!group.latestMessageAt || row.latestMessageAt > group.latestMessageAt)) {
      group.latestMessageAt = row.latestMessageAt
      group.anchorId = row.id
    }
  }
  const key = sort === 'waiting' ? 'oldestNeedsReplyAt' : 'latestMessageAt'
  return [...groups.values()].sort((a, b) => dateCompare(a[key], b[key], sort === 'newest')
    || a.id.localeCompare(b.id) * (sort === 'newest' ? -1 : 1))
}
const after = (row: SenderListGroup, cursor: CommsConversationCursor): boolean => {
  const key = cursor.sort === 'waiting' ? 'oldestNeedsReplyAt' : 'latestMessageAt'
  const direction = cursor.sort === 'newest' ? -1 : 1
  const difference = dateCompare(row[key], cursor.at ? new Date(cursor.at) : null, direction === -1)
  return difference > 0 || difference === 0 && row.id.localeCompare(cursor.id) * direction > 0
}
export const loadCommsSenderList = async (
  prisma: PrismaClient, where: Prisma.CommsConversationWhereInput,
    sort: CommsConversationSort, cursor?: string, binding?: string,
) => {
  const parsed = cursor ? decodeCommsConversationCursor(cursor, sort, binding) : null
  // Validate with the shared cursor contract; its id is the projection identity.
  if (cursor && !parsed) throw new Error('INVALID_SENDER_CURSOR')
  const rows = await prisma.commsConversation.findMany({ where, select: {
    id: true, oldestNeedsReplyAt: true, latestMessageAt: true,
    streams: { orderBy: { streamId: 'asc' }, select: { stream: { select: {
      identityId: true, endpointId: true, endpoint: { select: { provider: true } },
    } } } },
  } })
  const groups = groupCommsSenders(rows, sort).filter((row) => !parsed || after(row, parsed))
  const page = groups.slice(0, 50)
  const last = page.at(-1)
  return { groups: page,
    ...(groups.length > 50 && last ? { nextCursor: encodeCommsConversationCursor(sort, last, binding) } : {}) }
}
