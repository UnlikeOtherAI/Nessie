import type { T3SessionList, T3SessionRow } from '@nessie/schemas'

const REPLY_LIMIT_MS = 20_000
export type T3OrganizePatch = { sequence?: string; until: number; row: T3SessionRow }
const prefix = (generation: string, executorId: string) => JSON.stringify([generation, executorId]).slice(0, -1) + ','
export const t3ReplyKey = (generation: string, executorId: string, threadId: string) =>
  prefix(generation, executorId) + JSON.stringify(threadId) + ']'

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
  return lists.map(list => {
    const snapshot = list.snapshot
    if (!snapshot) return list
    const matches = [...patches.entries()].filter(([id]) => id.startsWith(prefix(generation, list.executorId)))
    for (const [id, saved] of matches) {
      if (now >= saved.until || list.snapshotSequence !== undefined && saved.sequence !== undefined
        && BigInt(list.snapshotSequence) >= BigInt(saved.sequence)) patches.delete(id)
    }
    const rows = snapshot.rows.map(row => {
      const patch = patches.get(t3ReplyKey(generation, list.executorId, row.id))
      return patch ? patchT3OrganizeRow(row, patch.row) : row
    })
    return { ...list, snapshot: { ...snapshot, rows } }
  })
}
