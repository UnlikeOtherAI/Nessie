import type { T3SessionList, T3SessionRow } from '@nessie/schemas'

const REPLY_LIMIT_MS = 20_000
export type T3OrganizePatch = { sequence?: string; until: number; row: T3SessionRow }
export const t3ReplyKey = (generation: string, executorId: string, threadId: string) =>
  JSON.stringify([generation, executorId, threadId])

export function t3OrganizeFields(row: T3SessionRow) {
  const { archived, archivedAt, settled, settledAt, pinned, pinnedAt, snoozed, snoozedUntil, group } = row
  return { archived, archivedAt, settled, settledAt, pinned, pinnedAt, snoozed, snoozedUntil, group }
}

export const patchT3OrganizeRow = (current: T3SessionRow, observed: T3SessionRow): T3SessionRow =>
  ({ ...current, ...t3OrganizeFields(observed), section: undefined })

export const makeT3OrganizePatch = (row: T3SessionRow, sequence: string | undefined, now: number): T3OrganizePatch =>
  ({ row, sequence, until: now + REPLY_LIMIT_MS })

export function withT3OrganizeReplies(patches: Map<string, T3OrganizePatch> | undefined, generation: string,
  lists: T3SessionList[], now = Date.now()): T3SessionList[] {
  if (!patches?.size) return lists
  for (const [key, patch] of patches) if (now >= patch.until) patches.delete(key)
  return lists.map(list => {
    const snapshot = list.snapshot
    if (!snapshot) return list
    const rows = snapshot.rows.map(row => {
      const patch = patches.get(t3ReplyKey(generation, list.executorId, row.id))
      if (!patch) return row
      // The full list and a computer-filtered list can observe the same
      // change on different polls. Keep the receipt for both queries.
      if (list.snapshotSequence !== undefined && patch.sequence !== undefined
        && BigInt(list.snapshotSequence) >= BigInt(patch.sequence)) return row
      return patchT3OrganizeRow(row, patch.row)
    })
    return { ...list, snapshot: { ...snapshot, rows } }
  })
}
