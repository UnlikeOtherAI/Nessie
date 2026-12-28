import { useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import type { TableCellValue, TableRow } from '@nessie/schemas'
import { useToasts } from '../../../../providers/ToastProvider'
import { copyText, editText, parseCellInput, tableEditBase } from './cell-format'
import type { CellCommit } from './CellEditor'
import { columnType, type GridColumn } from './column-types'
import {
  applyMove, followGridRange, rangeBox, selectedKeyAction, type GridCell, type GridRange, type GridSelection,
} from './grid-keys'
import { blockToClipboard, parseClipboardBlock, planPaste } from './paste'
import type { CellSaveResult, useRowWrites } from './useRowWrites'
import { valueRefusalSentence } from './value-refusals'

type Writes = Pick<ReturnType<typeof useRowWrites>, 'saveBlock'>

type ControllerInput = {
  rows: readonly TableRow[]
  columns: readonly GridColumn[]
  locale: string
  yesNo: { yes: string; no: string }
  writes: Writes
  /** Draw a cell's new value now and save it behind (`useOptimisticCells`). */
  save: (row: TableRow, column: GridColumn, value: TableCellValue) => Promise<CellSaveResult>
  /** Bring a cell on screen after the keyboard moved to it. */
  reveal: (cell: GridCell) => void
  canEdit: boolean
}

export type GridEditing = {
  cell: GridCell
  /** Keep the version and value that were on screen when the edit started. */
  original: TableRow
  columnId: string
  text: string
  error: string | null
}

const locate = (rows: readonly TableRow[], columns: readonly GridColumn[], rowId: string, columnId: string) => {
  const row = rows.findIndex((entry) => entry.id === rowId)
  const col = columns.findIndex((column) => column.id === columnId)
  return row < 0 || col < 0 ? null : { row, col }
}

/**
 * The grid's cursor: which cell (or block) is selected, which one is being
 * edited, and what every key, copy and paste does to them. A saved cell
 * closes and moves on at once; its save goes out behind it, and a value the
 * server refuses opens that cell again with the reason under it (or, while
 * the person is typing in another cell, says it in a toast).
 * docs/plans/2026-11-17-team-databases/interface.md → "Editing"
 */
export const useGridController = ({
  canEdit, columns, locale, reveal, rows, save, writes, yesNo,
}: ControllerInput) => {
  const { pushToast } = useToasts()
  const [selection, setSelection] = useState<GridSelection | null>(null)
  const range = useMemo(() => selection && followGridRange(selection, rows, columns), [selection, rows, columns])
  if (selection && !range) setSelection(null)
  const setRange = (next: GridRange | null) => setSelection(next && { range: next, rows, columns })
  const [editing, setEditing] = useState<GridEditing | null>(null)
  // A live read can move the row or column, or remove it entirely. Never
  // let the occupant of the old coordinates inherit the open editor.
  if (editing && (!canEdit || rows[editing.cell.row]?.id !== editing.original.id
    || columns[editing.cell.col]?.id !== editing.columnId)) {
    const cell = canEdit ? locate(rows, columns, editing.original.id, editing.columnId) : null
    setEditing(cell ? { ...editing, cell } : null)
    setRange(cell ? { anchor: cell, focus: cell } : null)
  }
  const bounds = { rows: rows.length, cols: columns.length }
  // What is on screen when a save answers, which is later than the press that made it.
  const latest = useRef({ columns, editing, rows })
  latest.current = { columns, editing, rows }

  const select = (cell: GridCell, extend = false) => {
    setRange({ anchor: extend && range ? range.anchor : cell, focus: cell })
  }

  const cellAt = (cell: GridCell) => ({ row: rows[cell.row], column: columns[cell.col] })

  const startEdit = (cell: GridCell, typed?: string) => {
    const { column, row } = cellAt(cell)
    if (!canEdit || !column || !row) return
    if (columnType(column) === 'boolean') { toggle(cell); return }
    setRange({ anchor: cell, focus: cell })
    setEditing({ cell, original: row, columnId: column.id,
      text: typed ?? editText(column, row.values[column.key], locale), error: null })
  }

  const toggle = (cell: GridCell) => {
    const { column, row } = cellAt(cell)
    if (!canEdit || !column || !row || columnType(column) !== 'boolean') return
    void save(row, column, row.values[column.key] !== true).then((result) => {
      if (result.kind === 'refused') pushToast({ title: result.sentence, body: '' })
    })
  }

  /** A refused value: its cell opens again with what was typed and why, unless another cell is being edited. */
  const reopen = (original: TableRow, columnId: string, text: string, sentence: string) => {
    const now = latest.current
    const cell = locate(now.rows, now.columns, original.id, columnId)
    if (now.editing || !cell) { pushToast({ title: sentence, body: '' }); return }
    setSelection({ range: { anchor: cell, focus: cell }, rows: now.rows, columns: now.columns })
    setEditing({ cell, original, columnId, text, error: sentence })
    reveal(cell)
  }

  const moveAfterCommit = (cell: GridCell, drow: number, dcol: number) => {
    // Saved by leaving the field: the cursor is wherever the person went, not moved from here.
    if (drow === 0 && dcol === 0) return
    const next = applyMove({ anchor: cell, focus: cell }, { kind: 'commit', drow, dcol }, bounds)
    setRange(next)
    reveal(next.anchor)
  }

  /** Save the open editor; true when it closed, false when it stays open with a reason. */
  const commit = ({ dcol, drow, text }: CellCommit): boolean => {
    if (!editing || latest.current.editing !== editing) return true
    const { column, row } = cellAt(editing.cell)
    const { original, columnId } = editing
    if (!canEdit || column?.id !== columnId || row?.id !== original.id) { setEditing(null); return true }
    const parsed = parseCellInput(column, text, locale, yesNo)
    if (!parsed.ok) {
      setEditing({ ...editing, text, error: valueRefusalSentence(parsed.code, column) })
      return false
    }
    // A toolbar action and the blur it causes can arrive before React has
    // removed the input. Only the first one owns this draft.
    latest.current.editing = null
    setEditing(null)
    moveAfterCommit(editing.cell, drow, dcol)
    const base = tableEditBase(original, row, column.key, parsed.value)
    if (!base) return true
    void save(base, column, parsed.value).then((result) => {
      if (result.kind === 'refused') reopen(original, column.id, text, result.sentence)
    })
    return true
  }

  const changeDraft = (text: string) => setEditing((current) => current ? { ...current, text, error: null } : null)
  const cancel = () => setEditing(null)

  /** Empty every selected cell, in one write. */
  const clearSelection = () => {
    if (!range || !canEdit) return
    const box = rangeBox(range)
    const block = Array.from({ length: box.rows }, () => Array.from({ length: box.cols }, () => ''))
    const plan = planPaste({ block, at: { row: box.top, col: box.left }, rows, columns, locale, yesNo })
    if (plan.rows.length) void writes.saveBlock(plan.rows, plan.skipped)
  }

  // A selected range can outlive grid focus. Header fields, gutter checkboxes
  // and other controls inside the grid own their keys and clipboard.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || event.defaultPrevented || editing || !range) return
    const { column } = cellAt(range.anchor)
    const action = selectedKeyAction(event, { toggles: column ? columnType(column) === 'boolean' : false })
    if (!action) return
    event.preventDefault()
    switch (action.kind) {
      case 'edit': startEdit(range.anchor); return
      case 'type': startEdit(range.anchor, action.text); return
      case 'toggle': toggle(range.anchor); return
      case 'clear': clearSelection(); return
      default: {
        const next = applyMove(range, action, bounds)
        setRange(next)
        reveal(next.focus)
      }
    }
  }

  const onCopy = (event: ClipboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || event.defaultPrevented || editing || !range) return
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
    if (event.target !== event.currentTarget || event.defaultPrevented || editing || !range || !canEdit) return
    const block = parseClipboardBlock(event.clipboardData.getData('text/plain'))
    if (block.length === 0) return
    event.preventDefault()
    const box = rangeBox(range)
    const plan = planPaste({ block, at: { row: box.top, col: box.left }, fill: { rows: box.rows, cols: box.cols },
      rows, columns, locale, yesNo })
    if (plan.rows.length || plan.skipped) void writes.saveBlock(plan.rows, plan.skipped)
  }

  return {
    range, setRange, select, editing, startEdit, changeDraft, commit, cancel, toggle, onKeyDown, onCopy, onPaste,
  }
}

export type GridController = ReturnType<typeof useGridController>
