import { useMemo } from 'react'
import type { TableSummaryParts } from '../query-state'
import type { TableBarPopoverSlotProps } from '../page/slot-props'
import { pickableFields, queryFields, readerLocale } from './fields'
import { FilterEditor } from './filter/FilterEditor'
import { ColumnsEditor } from './parts/ColumnsEditor'
import { SaveViewForm } from './parts/SaveViewForm'
import { SortEditor } from './parts/SortEditor'
import { sortableKeys, sortOptions } from './parts/sort-options'
import { SummariseEditor } from './parts/SummariseEditor'
import { keptOrder } from './summary'

const frame = 'grid w-[min(38rem,calc(100vw-2rem))] gap-3 p-4'

/**
 * What the bar's Filter, Sort, Columns, Summarise and Save as a view open.
 * Each edits one part of the one query the grid runs, as it is changed.
 * docs/plans/2026-11-17-team-databases/interface.md → "Filter, Sort, Columns, Summarise"
 */
export const TableBarPopoverSlot = ({ detail, onClose, popover, state }: TableBarPopoverSlotProps) => {
  const fields = useMemo(() => queryFields(detail.columns), [detail.columns])
  const locale = readerLocale()
  const summarise = (summary: TableSummaryParts | null) => {
    state.setSummary(summary)
    // A sort on what the summary no longer has goes with it.
    state.setOrder(keptOrder(state.parts.order, sortableKeys(fields, summary)))
  }
  switch (popover) {
    case 'filter':
      return (
        <div className={frame}>
          <FilterEditor fields={fields} locale={locale} onChange={state.setWhere} tableId={detail.table.id}
            value={state.parts.where} />
        </div>
      )
    case 'sort':
      return (
        <div className={frame}>
          <SortEditor onChange={state.setOrder} options={sortOptions(fields, state.parts.summary)}
            value={state.parts.order} />
        </div>
      )
    case 'columns':
      return (
        <div className="grid w-[min(20rem,calc(100vw-2rem))] gap-2 p-3">
          <ColumnsEditor fields={pickableFields(fields)} hidden={state.parts.hidden} onChange={state.setHidden} />
        </div>
      )
    case 'summarise':
      return (
        <div className={frame}>
          <SummariseEditor fields={fields} onChange={summarise} value={state.parts.summary} />
        </div>
      )
    case 'saveView':
      return <SaveViewForm detail={detail} onClose={onClose} state={state} />
  }
}
