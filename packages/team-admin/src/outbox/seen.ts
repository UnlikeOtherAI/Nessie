import type { OutboxItemSeenResult } from '@nessie/schemas'
import type { OutboxDb, OutboxScope } from './errors.js'
import { loadOutboxItem } from './rows.js'

/**
 * Per-user seen state for Outbox items. Recording seen requires only read
 * access to the item in the selected team, and compares against the item's
 * `contentVersion` so a later agent rewrite clears the seen mark until the
 * reviewer looks at the new version.
 */
export const markOutboxItemSeen = async (
  db: OutboxDb,
  scope: OutboxScope,
  id: string,
): Promise<OutboxItemSeenResult> => {
  const row = await loadOutboxItem(db, scope, id)
  const existing = await db.outboxItemSeen.findUnique({
    where: { itemId_userId: { itemId: row.id, userId: scope.userId } },
    select: { seenContentVersion: true },
  })
  const version = Math.max(existing?.seenContentVersion ?? 0, row.contentVersion)
  const now = new Date()
  await db.outboxItemSeen.upsert({
    where: { itemId_userId: { itemId: row.id, userId: scope.userId } },
    create: { itemId: row.id, userId: scope.userId, seenContentVersion: version, seenAt: now },
    update: { seenContentVersion: version, seenAt: now },
  })
  return { id: row.id, seen: true, contentVersion: row.contentVersion }
}

export const outboxSeenItemIds = async (
  db: OutboxDb,
  userId: string,
  rows: ReadonlyArray<{ id: string; contentVersion: number }>,
): Promise<ReadonlySet<string>> => {
  if (rows.length === 0) return new Set()
  const records = await db.outboxItemSeen.findMany({
    where: { userId, itemId: { in: rows.map((row) => row.id) } },
    select: { itemId: true, seenContentVersion: true },
  })
  const versions = new Map(records.map((record) => [record.itemId, record.seenContentVersion]))
  return new Set(
    rows
      .filter((row) => (versions.get(row.id) ?? 0) >= row.contentVersion)
      .map((row) => row.id),
  )
}
