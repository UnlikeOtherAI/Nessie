import type { Prisma } from '@prisma/client'

import { outboxItemNotFound, type OutboxDb } from './errors.js'

const metadata = { version: true, authorId: true, authorKind: true, savedAt: true } as const
const pinned = ['scheduled', 'sending', 'sent']

/** Scope both the item and the saved sender before returning version metadata or content. */
export const readOutboxToolHistory = async (
  db: OutboxDb, itemId: string, readable: Prisma.OutboxItemWhereInput,
  query: { beforeVersion?: number; version?: number }, senderIds?: readonly string[],
) => {
  const scope = { AND: [{ id: itemId }, readable] }
  const senders = senderIds ? { senderId: { in: [...senderIds] } } : {}
  if (query.version !== undefined) {
    const row = await db.outboxItemVersion.findFirst({ where: { itemId, item: readable, ...senders,
      version: query.version }, select: { ...metadata, subject: true, body: true, to: true, cc: true } })
    if (row) return row
    // Legacy pinned items may predate snapshot storage. Only the reviewed working copy survived.
    const legacy = await db.outboxItem.findFirst({ where: { ...scope, status: { in: pinned },
      contentVersion: query.version, previousVersions: { none: { version: query.version } },
      ...(senderIds ? { OR: [{ emailSenderEndpointId: { in: [...senderIds] } },
        { emailSenderEndpointId: null, endpointId: { in: [...senderIds] } }] } : {}) },
      select: { body: true, subject: true, emailTo: true, emailCc: true, recipientAddress: true } })
    if (!legacy) throw outboxItemNotFound()
    return { version: query.version, savedAt: null, authorKind: null, authorId: null, body: legacy.body,
      subject: legacy.subject, to: legacy.emailTo ?? legacy.recipientAddress, cc: legacy.emailCc }
  }
  const item = await db.outboxItem.findFirst({ where: scope, select: {
    contentVersion: true, status: true, emailSenderEndpointId: true, endpointId: true,
    previousVersions: { where: { ...senders, ...(query.beforeVersion ? { version: { lt: query.beforeVersion } } : {}) },
      select: metadata, orderBy: { version: 'desc' }, take: 22 },
  } })
  if (!item) throw outboxItemNotFound()
  const frozen = pinned.includes(item.status)
  const rows = item.previousVersions.filter(row => frozen || row.version < item.contentVersion)
  if (frozen && (!query.beforeVersion || item.contentVersion < query.beforeVersion)
      && (!senderIds || senderIds.includes(item.emailSenderEndpointId ?? item.endpointId))
      && rows[0]?.version !== item.contentVersion
      && !await db.outboxItemVersion.count({ where: { itemId, version: item.contentVersion, item: readable } })) {
    rows.unshift({ version: item.contentVersion, authorKind: null, authorId: null, savedAt: null })
  }
  return { versions: rows.slice(0, 20), nextBefore: rows.length > 20 ? rows[19]!.version : null }
}
