import type { TableCellValue, TableRow } from '@nessie/schemas'

// The cells this tab has changed that a read has not brought back yet. The
// grid draws a change the moment it is made and saves it behind; until the
// rows are read again, the value shown is the one typed, whatever an earlier
// read still holds. A cell leaves once a read carries the row at the version
// its save answered with, or at once when its save was refused.
// docs/standards/team-tables.md → "Editing in the grid"

/** One changed cell: the value shown, which change it was, and the row version its save answered with. */
export type PendingCell = { value: TableCellValue; change: number; savedAt?: number }

/** Row id → column key → its changed cell. */
export type CellOverlay = ReadonlyMap<string, ReadonlyMap<string, PendingCell>>

export const EMPTY_OVERLAY: CellOverlay = new Map()

const withCell = (
  overlay: CellOverlay, rowId: string, key: string, update: (cell: PendingCell | undefined) => PendingCell | null,
): CellOverlay => {
  const cells = overlay.get(rowId)
  const before = cells?.get(key)
  const after = update(before)
  if (after === before || (after === null && before === undefined)) return overlay
  const nextCells = new Map(cells)
  if (after) nextCells.set(key, after)
  else nextCells.delete(key)
  const next = new Map(overlay)
  if (nextCells.size > 0) next.set(rowId, nextCells)
  else next.delete(rowId)
  return next
}

/** Show `value` in this cell now; a later change to the same cell replaces it. */
export const putCell = (overlay: CellOverlay, rowId: string, key: string, value: TableCellValue, change: number) =>
  withCell(overlay, rowId, key, () => ({ change, value }))

/** The save of `change` was accepted at `version`: shown until a read carries that version. */
export const savedCell = (overlay: CellOverlay, rowId: string, key: string, change: number, version: number) =>
  withCell(overlay, rowId, key, (cell) => cell && cell.change === change ? { ...cell, savedAt: version } : cell ?? null)

/** The save of `change` was refused: the cell shows what the rows hold again. */
export const dropCell = (overlay: CellOverlay, rowId: string, key: string, change: number) =>
  withCell(overlay, rowId, key, (cell) => cell && cell.change === change ? null : cell ?? null)

/** Whether a read has caught up with this cell: its row is at or past the version the save answered with. */
const caughtUp = (cell: PendingCell, row: TableRow): boolean =>
  cell.savedAt !== undefined && row.version >= cell.savedAt

/** The rows as the person sees them: each read row with this tab's changes over it. */
export const withOverlay = (rows: readonly TableRow[], overlay: CellOverlay): readonly TableRow[] => {
  if (overlay.size === 0) return rows
  return rows.map((row) => {
    const cells = overlay.get(row.id)
    if (!cells) return row
    let values: Record<string, TableCellValue> | null = null
    let version = row.version
    for (const [key, cell] of cells) {
      if (caughtUp(cell, row)) continue
      values ??= { ...row.values }
      values[key] = cell.value
      // The version the save answered with is the one the next save of this row must name.
      if (cell.savedAt !== undefined && cell.savedAt > version) version = cell.savedAt
    }
    return values ? { ...row, values, version } : row
  })
}

/** The overlay without the cells a read has caught up with; the same object when there are none. */
export const pruneOverlay = (overlay: CellOverlay, rows: readonly TableRow[]): CellOverlay => {
  let next = overlay
  for (const row of rows) {
    const cells = next.get(row.id)
    if (!cells) continue
    for (const [key, cell] of cells) {
      if (caughtUp(cell, row)) next = withCell(next, row.id, key, () => null)
    }
  }
  return next
}
