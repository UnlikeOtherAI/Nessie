import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TableCellValue, TableRow } from '@nessie/schemas'
import { dropCell, EMPTY_OVERLAY, pruneOverlay, putCell, savedCell, withOverlay } from './cell-overlay'
import type { GridColumn } from './column-types'
import type { CellSaveResult, useRowWrites } from './useRowWrites'

type Writes = Pick<ReturnType<typeof useRowWrites>, 'saveCell'>

/**
 * The grid's rows with this tab's changes drawn at once: a saved value is on
 * screen the moment Enter is pressed or a box is ticked, and the save goes
 * out behind it. A refused value goes back to what the row holds; someone
 * else's change found first shows theirs.
 * docs/plans/2026-11-17-team-databases/interface.md → "Editing"
 */
export const useOptimisticCells = (read: readonly TableRow[], writes: Writes) => {
  const [overlay, setOverlay] = useState(EMPTY_OVERLAY)
  const changes = useRef(0)
  // A read that has caught up with a change takes over from it.
  useEffect(() => setOverlay((current) => pruneOverlay(current, read)), [read])
  const rows = useMemo(() => withOverlay(read, overlay), [read, overlay])
  const { saveCell } = writes

  const save = useCallback(async (
    row: TableRow, column: GridColumn, value: TableCellValue,
  ): Promise<CellSaveResult> => {
    const change = ++changes.current
    const key = column.key
    setOverlay((current) => putCell(current, row.id, key, value, change))
    const result = await saveCell(row, column, value)
    setOverlay((current) => {
      if (result.kind === 'saved') return savedCell(current, row.id, key, change, result.version)
      if (result.kind === 'conflict') {
        if (current.get(row.id)?.get(key)?.change !== change) return current
        const theirs = putCell(current, row.id, key, result.current.values[key] ?? null, change)
        return savedCell(theirs, row.id, key, change, result.current.version)
      }
      return dropCell(current, row.id, key, change)
    })
    return result
  }, [saveCell])

  return { rows, save }
}
