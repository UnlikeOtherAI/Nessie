import type { TableRow } from '@nessie/schemas'

/** The insert was acknowledged but its row may be pages beyond the current read. */
export type InsertedRow = { row: TableRow; after: number }

/** Place local rows where Add row opened them. Appending them after each
 * new page would move an active editor out of the virtual window on scroll. */
export const withInsertedRows = (loaded: TableRow[], inserted: InsertedRow[]) => {
  if (!inserted.length) return { rows: loaded, pending: inserted }
  const seen = new Set(loaded.map(row => row.id))
  const unseen = inserted.filter(item => !seen.has(item.row.id))
  const pending = unseen.length === inserted.length ? inserted : unseen
  if (!pending.length) return { rows: loaded, pending }
  const rows: TableRow[] = []
  let cursor = 0
  for (const { after, row } of pending) {
    while (cursor < after && cursor < loaded.length) {
      const existing = loaded[cursor++]
      if (existing) rows.push(existing)
    }
    rows.push(row)
  }
  return { rows: rows.concat(loaded.slice(cursor)), pending }
}
