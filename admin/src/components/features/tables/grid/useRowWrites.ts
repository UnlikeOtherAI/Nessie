import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import {
  TABLE_FIXED_LIMITS, type TableCellValue, type TableDetailResponse, type TableRow, type TableRowOutcome,
} from '@nessie/schemas'
import { useToasts } from '../../../../providers/ToastProvider'
import { tableRefusalMessage, useWriteTableRows } from '../api'
import { actorName, formatCount } from '../present'
import type { GridColumn } from './column-types'
import { outcomeRefusalSentence } from './value-refusals'

// Saving one cell, adding a row: each is one row write, and what the server
// answered decides what the person sees next.
// docs/plans/2026-11-17-team-databases/interface.md → "Editing", "New row"

export type CellSaveResult =
  /** Saved; the rows are read again. */
  | { kind: 'saved' }
  /** Someone changed the row first: the cell shows theirs, and the toast offers this person's back. */
  | { kind: 'conflict' }
  /** The value does not fit: the editor stays open with this sentence under it. */
  | { kind: 'refused'; sentence: string }

export const useRowWrites = (detail: TableDetailResponse) => {
  const { t } = useTranslation('tablesGrid')
  const { t: tq } = useTranslation('tablesQuery')
  const { pushToast } = useToasts()
  const write = useWriteTableRows(detail.table.id)
  const tableKey = detail.table.key
  const { mutateAsync } = write

  /** The one update a cell's save is, carrying the version the person saw. */
  const sendCell = useCallback(async (
    row: Pick<TableRow, 'id' | 'version'>, column: GridColumn, value: TableCellValue,
  ): Promise<TableRowOutcome | { failed: string }> => {
    try {
      const result = await mutateAsync({ table: tableKey, mode: 'update',
        rows: [{ id: row.id, values: { [column.key]: value }, ifVersion: row.version }] })
      return result.outcomes[0] ?? { failed: t('save.noAnswer') }
    } catch (error) {
      return { failed: tableRefusalMessage(error, { kind: column.kind,
        ...(column.kind === 'text' ? { format: column.options.format } : {}) }) }
    }
  }, [mutateAsync, t, tableKey])

  const saveCell = useCallback(async (
    row: Pick<TableRow, 'id' | 'version'>, column: GridColumn, value: TableCellValue,
  ): Promise<CellSaveResult> => {
    const outcome = await sendCell(row, column, value)
    if ('failed' in outcome) return { kind: 'refused', sentence: outcome.failed }
    if (outcome.status === 'accepted') return { kind: 'saved' }
    const refusal = outcome.error
    if (refusal?.code === 'version_conflict' && outcome.current) {
      const current = outcome.current
      pushToast({
        // Who changed it first, named when the answer is served; "Someone" only when the name is gone.
        title: outcome.currentBy ? tq('conflict.named', { name: actorName(outcome.currentBy) }) : t('conflict.title'),
        body: '', actionLabel: t('conflict.useMine'),
        onOpen: () => {
          void sendCell(current, column, value).then((again) => {
            if ('failed' in again) pushToast({ title: again.failed, body: '' })
            else if (again.status !== 'accepted') {
              pushToast({ title: again.error ? outcomeRefusalSentence(again.error, column) : t('save.noAnswer'), body: '' })
            }
          })
        },
      })
      return { kind: 'conflict' }
    }
    return { kind: 'refused', sentence: refusal ? outcomeRefusalSentence(refusal, column) : t('save.noAnswer') }
  }, [pushToast, sendCell, t, tq])

  /** A new empty row; null when it was refused, after saying why. */
  const addRow = useCallback(async (): Promise<TableRow | null> => {
    try {
      const result = await mutateAsync({ table: tableKey, mode: 'insert', rows: [{ values: {} }] })
      const outcome = result.outcomes[0]
      if (outcome?.status === 'accepted' && outcome.id && outcome.version) {
        return { id: outcome.id, version: outcome.version, values: {} }
      }
      const code = outcome?.error?.code
      pushToast({ title: code ? tableRefusalMessageForCode(code) : t('save.noAnswer'), body: '' })
      return null
    } catch (error) {
      pushToast({ title: tableRefusalMessage(error), body: '' })
      return null
    }
  }, [mutateAsync, pushToast, t, tableKey])

  /**
   * A pasted or cleared block: one update for every row it lands on, each with
   * the version the person saw. Cells that did not fit, or rows changed
   * meanwhile, are left as they are and counted in one toast.
   */
  const saveBlock = useCallback(async (
    rows: Array<{ id: string; values: Record<string, TableCellValue>; ifVersion: number }>, skipped: number,
  ) => {
    let refused = skipped
    try {
      for (let start = 0; start < rows.length; start += TABLE_FIXED_LIMITS.maxRowsPerWrite) {
        const result = await mutateAsync({ table: tableKey, mode: 'update',
          rows: rows.slice(start, start + TABLE_FIXED_LIMITS.maxRowsPerWrite) })
        refused += result.refused
      }
    } catch (error) {
      pushToast({ title: tableRefusalMessage(error), body: '' })
      return
    }
    if (refused > 0) {
      pushToast({ title: t('paste.skipped', { count: refused, formatted: formatCount(refused) }), body: '' })
    }
  }, [mutateAsync, pushToast, t, tableKey])

  return { saveCell, saveBlock, addRow, write }
}

/** A refusal's sentence by its code alone, for an outcome that names no column the grid can point at. */
const tableRefusalMessageForCode = (code: string): string =>
  tableRefusalMessage(new ApiClientError(code, code, 422))
