import { useCallback, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import type { TableRow } from '@nessie/schemas'
import { copyText, editText, parseCellInput } from './cell-format'
import type { CellCommit } from './CellEditor'
import { columnType, type GridColumn } from './column-types'
import {
  applyMove, rangeBox, selectedKeyAction, type GridCell, type GridRange,
} from './grid-keys'
import { blockToClipboard, parseClipboardBlock, planPaste } from './paste'
import type { useRowWrites } from './useRowWrites'
import { valueRefusalSentence } from './value-refusals'

type Writes = ReturnType<typeof useRowWrites>

type ControllerInput = {
  rows: readonly TableRow[]
  columns: readonly GridColumn[]
  locale: string
  yesNo: { yes: string; no: string }
  writes: Writes
  /** Bring a cell on screen after the keyboard moved to it. */
  reveal: (cell: GridCell) => void
  canEdit: boolean
}

export type GridEditing = { cell: GridCell; initialText: string; error: string | null; pending: boolean }

/**
 * The grid's cursor: which cell (or block) is selected, which one is being
 * edited, and what every key, copy and paste does to them.
 * docs/plans/2026-11-17-team-databases/interface.md → "Editing"
 */
export const useGridController = ({ canEdit, columns, locale, reveal, rows, writes, yesNo }: ControllerInput) => {
  const [range, setRange] = useState<GridRange | null>(null)
  const [editing, setEditing] = useState<GridEditing | null>(null)
  const bounds = { rows: rows.length, cols: columns.length }

  const select = useCallback((cell: GridCell, extend = false) => {
    setRange((current) => extend && current ? { anchor: current.anchor, focus: cell } : { anchor: cell, focus: cell })
  }, [])

  const cellAt = (cell: GridCell) => ({ row: rows[cell.row], column: columns[cell.col] })

  const startEdit = (cell: GridCell, typed?: string) => {
    const { column, row } = cellAt(cell)
    if (!canEdit || !column || !row) return
    if (columnType(column) === 'boolean') { void toggle(cell); return }
    setRange({ anchor: cell, focus: cell })
    setEditing({ cell, initialText: typed ?? editText(column, row.values[column.key], locale), error: null,
      pending: false })
  }

  const toggle = async (cell: GridCell) => {
    const { column, row } = cellAt(cell)
    if (!canEdit || !column || !row || columnType(column) !== 'boolean') return
    await writes.saveCell(row, column, row.values[column.key] !== true)
  }

  const moveAfterCommit = (cell: GridCell, drow: number, dcol: number) => {
    // Saved by leaving the field: the cursor is wherever the person went, not moved from here.
    if (drow === 0 && dcol === 0) return
    const next = applyMove({ anchor: cell, focus: cell }, { kind: 'commit', drow, dcol }, bounds)
    setRange(next)
    reveal(next.anchor)
  }

  /** Save the open editor; true when it closed, false when it stays open with a reason. */
  const commit = async ({ dcol, drow, text }: CellCommit): Promise<boolean> => {
    if (!editing) return true
    const { column, row } = cellAt(editing.cell)
    if (!column || !row) { setEditing(null); return true }
    const parsed = parseCellInput(column, text, locale, yesNo)
    if (!parsed.ok) {
      setEditing({ ...editing, error: valueRefusalSentence(parsed.code, column) })
      return false
    }
    const before = row.values[column.key] ?? null
    if (parsed.value === before) { setEditing(null); moveAfterCommit(editing.cell, drow, dcol); return true }
    setEditing({ ...editing, pending: true, error: null })
    const result = await writes.saveCell(row, column, parsed.value)
    if (result.kind === 'refused') {
      setEditing((current) => current ? { ...current, pending: false, error: result.sentence } : current)
      return false
    }
    setEditing(null)
    moveAfterCommit(editing.cell, drow, dcol)
    return true
  }

  const cancel = () => setEditing(null)

  /** Empty every selected cell, in one write. */
  const clearSelection = () => {
    if (!range || !canEdit) return
    const box = rangeBox(range)
    const block = Array.from({ length: box.rows }, () => Array.from({ length: box.cols }, () => ''))
    const plan = planPaste({ block, at: { row: box.top, col: box.left }, rows, columns, locale, yesNo })
    if (plan.rows.length) void writes.saveBlock(plan.rows, plan.skipped)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (editing || !range) return
    const { column } = cellAt(range.anchor)
    const action = selectedKeyAction(event, { toggles: column ? columnType(column) === 'boolean' : false })
    if (!action) return
    event.preventDefault()
    switch (action.kind) {
      case 'edit': startEdit(range.anchor); return
      case 'type': startEdit(range.anchor, action.text); return
      case 'toggle': void toggle(range.anchor); return
      case 'clear': clearSelection(); return
      default: {
        const next = applyMove(range, action, bounds)
        setRange(next)
        reveal(next.focus)
      }
    }
  }

  const onCopy = (event: ClipboardEvent<HTMLElement>) => {
    if (editing || !range) return
    const box = rangeBox(range)
    const block = Array.from({ length: box.rows }, (_, r) => Array.from({ length: box.cols }, (__, c) => {
      const row = rows[box.top + r]
      const column = columns[box.left + c]
      return row && column ? copyText(column, row.values[column.key], yesNo) : ''
    }))
    event.clipboardData.setData('text/plain', blockToClipboard(block))
    event.preventDefault()
  }

  const onPaste = (event: ClipboardEvent<HTMLElement>) => {
    if (editing || !range || !canEdit) return
    const block = parseClipboardBlock(event.clipboardData.getData('text/plain'))
    if (block.length === 0) return
    event.preventDefault()
    const box = rangeBox(range)
    const plan = planPaste({ block, at: { row: box.top, col: box.left }, fill: { rows: box.rows, cols: box.cols },
      rows, columns, locale, yesNo })
    if (plan.rows.length || plan.skipped) void writes.saveBlock(plan.rows, plan.skipped)
  }

  return { range, setRange, select, editing, startEdit, commit, cancel, toggle, onKeyDown, onCopy, onPaste }
}

export type GridController = ReturnType<typeof useGridController>
