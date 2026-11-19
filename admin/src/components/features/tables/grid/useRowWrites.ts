import { useCallback, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import {
  TABLE_FIXED_LIMITS, type TableCellValue, type TableDetailResponse, type TableRow, type TableRowOutcome,
} from '@nessie/schemas'
import { useToasts } from '../../../../providers/ToastProvider'
import { refreshAfterRowWrites, tableRefusalMessage, useWriteTableRows } from '../api'
import { actorName, formatCount } from '../present'
import type { GridColumn } from './column-types'
import { outcomeRefusalSentence } from './value-refusals'

// Saving one cell, adding a row, a pasted block: each is one row write, and
// what the server answered decides what the person sees next.
//
// Writes go out one at a time, in the order they were made, so a second edit
// of a row names the version the first one answered with (`savedVersions`)
// rather than refusing as someone else's change. Nothing waits for the rows
// to be read again: they are read once, after the last write of a run has
// settled, which is what keeps typing in the grid from waiting on the server.
// docs/plans/2026-11-17-team-databases/interface.md → "Editing", "New row"

export type CellSaveResult =
  /** Saved at this row version; the rows are read again once the writes have settled. */
  | { kind: 'saved'; version: number }
  /** Someone changed the row first: the cell shows theirs, and the toast offers this person's back. */
  | { kind: 'conflict'; current: TableRow }
  /** The value does not fit: the editor stays open with this sentence under it. */
  | { kind: 'refused'; sentence: string }

/** The version a row write names: the one the person saw, or this tab's own later save of the row. */
const versionOf = (saved: ReadonlyMap<string, number>, row: Pick<TableRow, 'id' | 'version'>): number =>
  Math.max(row.version, saved.get(row.id) ?? 0)

const remember = (saved: Map<string, number>, rowId: string, version: number | null | undefined) => {
  if (version && version > (saved.get(rowId) ?? 0)) saved.set(rowId, version)
}

export const useRowWrites = (detail: TableDetailResponse) => {
  const { t } = useTranslation('tablesGrid')
  const { t: tq } = useTranslation('tablesQuery')
  const { pushToast } = useToasts()
  const client = useQueryClient()
  const tableId = detail.table.id
  const write = useWriteTableRows(tableId, { refresh: false })
  const tableKey = detail.table.key
  const { mutateAsync } = write
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const inFlight = useRef(0)
  // The version each row's last accepted write answered with, before any read brings it back.
  const savedVersions = useRef(new Map<string, number>())

  /** One write after the ones before it; the rows are read again once none is left. */
  const inTurn = useCallback(<T>(task: () => Promise<T>): Promise<T> => {
    inFlight.current += 1
    const result = queue.current.then(task)
    queue.current = result.catch(() => undefined)
    void result.catch(() => undefined).finally(() => {
      inFlight.current -= 1
      if (inFlight.current === 0) void refreshAfterRowWrites(client, tableId)
    })
    return result
  }, [client, tableId])

  /** The one update a cell's save is, carrying the version the person saw (or this tab's own last save). */
  const sendCell = useCallback((
    row: Pick<TableRow, 'id' | 'version'>, column: GridColumn, value: TableCellValue,
  ): Promise<TableRowOutcome | { failed: string }> => inTurn(async () => {
    try {
      const result = await mutateAsync({ table: tableKey, mode: 'update',
        rows: [{ id: row.id, values: { [column.key]: value }, ifVersion: versionOf(savedVersions.current, row) }] })
      const outcome = result.outcomes[0]
      if (!outcome) return { failed: t('save.noAnswer') }
      const answered = outcome.status === 'accepted' ? outcome.version : outcome.current?.version
      remember(savedVersions.current, row.id, answered)
      return outcome
    } catch (error) {
      return { failed: tableRefusalMessage(error, { kind: column.kind,
        ...(column.kind === 'text' ? { format: column.options.format } : {}) }) }
    }
  }), [inTurn, mutateAsync, t, tableKey])

  const saveCell = useCallback(async (
    row: Pick<TableRow, 'id' | 'version'>, column: GridColumn, value: TableCellValue,
  ): Promise<CellSaveResult> => {
    const outcome = await sendCell(row, column, value)
    if ('failed' in outcome) return { kind: 'refused', sentence: outcome.failed }
    if (outcome.status === 'accepted' && outcome.version) return { kind: 'saved', version: outcome.version }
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
      return { kind: 'conflict', current }
    }
    return { kind: 'refused', sentence: refusal ? outcomeRefusalSentence(refusal, column) : t('save.noAnswer') }
  }, [pushToast, sendCell, t, tq])

  /** A new empty row; null when it was refused, after saying why. */
  const addRow = useCallback((): Promise<TableRow | null> => inTurn(async () => {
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
  }), [inTurn, mutateAsync, pushToast, t, tableKey])

  /**
   * A pasted or cleared block: one update for every row it lands on, each with
   * the version the person saw. Cells that did not fit, or rows changed
   * meanwhile, are left as they are and counted in one toast.
   */
  const saveBlock = useCallback((
    rows: Array<{ id: string; values: Record<string, TableCellValue>; ifVersion: number }>, skipped: number,
  ) => inTurn(async () => {
    let refused = skipped
    try {
      for (let start = 0; start < rows.length; start += TABLE_FIXED_LIMITS.maxRowsPerWrite) {
        const slice = rows.slice(start, start + TABLE_FIXED_LIMITS.maxRowsPerWrite).map((row) => ({
          ...row, ifVersion: versionOf(savedVersions.current, { id: row.id, version: row.ifVersion }),
        }))
        const result = await mutateAsync({ table: tableKey, mode: 'update', rows: slice })
        result.outcomes.forEach((outcome) => {
          if (outcome.id) remember(savedVersions.current, outcome.id, outcome.version)
        })
        refused += result.refused
      }
    } catch (error) {
      pushToast({ title: tableRefusalMessage(error), body: '' })
      return
    }
    if (refused > 0) {
      pushToast({ title: t('paste.skipped', { count: refused, formatted: formatCount(refused) }), body: '' })
    }
  }), [inTurn, mutateAsync, pushToast, t, tableKey])

  return { saveCell, saveBlock, addRow, write }
}

/** A refusal's sentence by its code alone, for an outcome that names no column the grid can point at. */
const tableRefusalMessageForCode = (code: string): string =>
  tableRefusalMessage(new ApiClientError(code, code, 422))
