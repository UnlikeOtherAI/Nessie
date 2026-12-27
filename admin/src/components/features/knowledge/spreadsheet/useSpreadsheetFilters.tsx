import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Model } from '@ironcalc/wasm'
import { columnIndexToLabel, type SpreadsheetSelection } from '@nessie/schemas'
import {
  useFilterLayout, useRestructureSpreadsheet, useSetSpreadsheetFilter, useSpreadsheetFilter,
  type SpreadsheetFilterModel,
} from '../../../../facades/knowledge/spreadsheet-hooks'
import { QueryState } from '../../../shared/QueryState'
import { FilterChipsBar } from './FilterChipsBar'
import { FilterHeaderButtons } from './FilterHeaderButtons'
import { FilterForm, FilterPopover } from './FilterPopover'
import { firstFilterRange } from './filter-range'

type Target = {
  sheet: number
  column: number
  selection: SpreadsheetSelection
  anchor: { current: HTMLButtonElement | null }
}

/** The toolbar starts a filter or edits one. A header funnel always edits an existing filter. */
export const useSpreadsheetFilters = ({
  canWrite, model, onError, pageId, revision, selection, sheet,
}: {
  canWrite: boolean
  model: Model | null
  onError: (action: string) => () => void
  pageId: string
  revision: number
  selection?: SpreadsheetSelection
  sheet: number
}) => {
  const { t } = useTranslation('spreadsheet')
  const { t: common } = useTranslation('common')
  const toolbar = useRef<HTMLButtonElement>(null)
  const gridBounds = useRef<HTMLDivElement>(null)
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const active = canWrite && model && target?.sheet === sheet ? target : null
  const close = () => setTarget(null)
  const read = useSpreadsheetFilter(pageId, sheet)
  const saved = read.data
  const first = Boolean(active) && saved === null && !read.isError
  const layout = useFilterLayout(pageId, sheet, first)
  const writes = useSetSpreadsheetFilter(pageId)
  const sort = useRestructureSpreadsheet(pageId)
  const pending = writes.set.isPending || writes.clear.isPending || writes.reapply.isPending

  useEffect(() => {
    setContainer(model ? gridBounds.current?.querySelector<HTMLElement>('.ic-worksheet-sheet-container') ?? null : null)
  }, [model, revision])

  const show = () => {
    if (!canWrite || !model || !selection) return
    setTarget(active?.anchor === toolbar ? null : { anchor: toolbar, column: selection.c0, selection, sheet })
  }

  // A draft only exists while the picker is open. Cancel must never add funnels or write a filter.
  const range = useMemo(() => {
    if (saved) return saved.range
    if (!active || !first || !layout.data || layout.isFetching) return null
    return firstFilterRange(active.selection, layout.data.extent)
  }, [active, first, layout.data, layout.isFetching, saved])
  const column = active && range && active.column >= range.c0 && active.column <= range.c1
    ? active.column : range?.c0 ?? active?.column ?? 1
  const headerLabels = useMemo(() => {
    if (!model || !saved) return undefined
    const labels: Record<number, string> = {}
    for (let col = saved.range.c0; col <= saved.range.c1; col += 1) {
      labels[col] = model.getFormattedCellValue(sheet, saved.range.r0, col)
    }
    return labels
    // The workbook mutates in place. Re-read its cells on each revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, revision, saved, sheet])
  const values = useMemo(() => {
    const distinct = new Set<string>()
    if (model && active && range) {
      for (const row of model.getRowsWithData(sheet, column)) {
        if (row <= range.r0 || row > range.r1) continue
        const value = model.getFormattedCellValue(sheet, row, column)
        if (value) distinct.add(value)
      }
    }
    return [...distinct].sort((left, right) => left.localeCompare(right))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, column, model, range, revision, sheet])

  const clearAll = () => writes.clear.mutate(sheet, { onError: onError(t('clearFiltersAction')) })
  const clearColumn = (col: number) => {
    if (!saved) return
    const columns = { ...saved.columns }
    delete columns[col]
    // With no chips left there would be no Clear all button to release the range.
    if (Object.keys(columns).length === 0) return clearAll()
    writes.set.mutate({ model: { ...saved, columns }, sheet }, { onError: onError(t('clearFilterAction')) })
  }

  const chips = saved ? <FilterChipsBar canWrite={canWrite} headerLabels={headerLabels} model={saved}
    onClearAll={clearAll} onClearColumn={clearColumn}
    onReapply={() => writes.reapply.mutate(sheet, { onError: onError(t('reapply')) })} pending={pending} /> : null
  const headers = canWrite && saved ? <FilterHeaderButtons
    activeColumns={new Set(Object.keys(saved.columns).map(Number))}
    bounds={gridBounds.current} container={container} model={model}
    onOpen={(col, anchor) => setTarget({ column: col, anchor: { current: anchor }, selection: saved.range, sheet })}
    range={saved.range} revision={revision} sheet={sheet} /> : null

  const title = (active && range ? model?.getFormattedCellValue(sheet, range.r0, column).trim() : '')
    || t('columnNamed', { column: columnIndexToLabel(column) })
  const filter: SpreadsheetFilterModel | null = saved ?? (range
    ? { appliedAtSeq: '0', columns: {}, hiddenRows: [], range } : null)
  const panel = active ? (
    <FilterPopover anchorRef={active.anchor} onClose={close} title={title}>
      <QueryState errorLabel={t('actionFailed', { action: t('filter') })} loadingLabel={common('loading')}
        emptyLabel={t('filterNeedsRows')} isEmpty={!filter}
        query={first ? { isLoading: layout.isFetching, isError: layout.isError, refetch: layout.refetch } : read}>
        {() => filter && <FilterForm key={column} columnValues={values} criterion={filter.columns[column]} title={title}
          onApply={(criterion) => {
            writes.set.mutate({ model: { ...filter, columns: { ...filter.columns, [column]: criterion } }, sheet },
              { onError: onError(t('filter')) })
            close()
          }}
          onClear={() => { clearColumn(column); close() }}
          onClose={close}
          onSort={(direction) => {
            sort.mutate({ action: 'sort', hasHeaderRow: true, keys: [{ column, direction }], range: filter.range, sheet },
              { onError: onError(t('sort')) })
            close()
          }} />}
      </QueryState>
    </FilterPopover>
  ) : null

  return { chips, filtered: Boolean(saved), gridBounds, headerLabels, headers, open: !!active, panel, show, toolbar }
}
