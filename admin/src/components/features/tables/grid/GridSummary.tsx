import '../table-sheet.css'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableCellValue, TableDetailResponse, TableResultColumn } from '@nessie/schemas'
import { SkeletonBlock } from '../../../primitives/Skeleton'
import { useTableQuery } from '../api'
import type { TableQueryState } from '../useTableQueryState'
import { formatCell, formatDate, formatInstant, formatNumber } from './cell-format'
import { liveColumns, type GridColumn } from './column-types'
import { GridLoadFailed, SummaryLine } from './GridStates'
import { groupFilter } from './summary-filter'
import { queryFields } from '../query/fields'
import { outputName } from '../query/summary'

type GridSummaryProps = {
  detail: TableDetailResponse
  state: TableQueryState
  locale: string
  yesNo: { yes: string; no: string }
}

/** One answer of a summary in the form of what it reads: a column's own form, or a figure. */
const summaryText = (
  output: TableResultColumn, value: TableCellValue | undefined, columns: readonly GridColumn[], locale: string,
  yesNo: { yes: string; no: string },
): string => {
  if (value === null || value === undefined) return ''
  const column = output.columnId ? columns.find((candidate) => candidate.id === output.columnId) : undefined
  if (column && column.kind === output.kind) return formatCell(column, value, locale, yesNo)
  if (output.kind === 'integer' || output.kind === 'decimal') return formatNumber(value as number | string, locale)
  if (output.kind === 'date') return formatDate(String(value), locale)
  if (output.kind === 'instant') return formatInstant(String(value), locale)
  return String(value)
}

/**
 * A summary: one read-only row per group under "Showing a summary. Show the
 * rows". A group's row opens the rows of that group.
 * docs/plans/2026-11-17-team-databases/interface.md → "Summarise"
 */
export const GridSummary = ({ detail, locale, state, yesNo }: GridSummaryProps) => {
  const { t } = useTranslation('tablesGrid')
  const summary = useTableQuery(detail.table.id, state.query.mode === 'aggregate' ? state.query : null)
  const result = summary.data?.mode === 'aggregate' ? summary.data : null
  const confirmed = summary.isPlaceholderData || summary.isError ? null : result?.total ?? null
  const columns = liveColumns(detail.columns)
  const { setResult } = state
  useEffect(() => {
    setResult(confirmed === null ? null : { mode: 'aggregate', total: confirmed })
  }, [confirmed, setResult])
  const dimensions = state.parts.summary?.dimensions ?? []
  const fields = queryFields(detail.columns)
  // A group and a measure are headed in the words Summarise used to pick them.
  const heading = (output: TableResultColumn): string =>
    (state.parts.summary ? outputName(output.key, state.parts.summary, fields) : null) ?? output.name
  const instantFields = new Set(columns.filter((column) => column.kind === 'instant').map((column) => column.key))

  const openGroup = (group: Record<string, TableCellValue>) => {
    const where = groupFilter({ where: state.parts.where, dimensions, group, instantFields })
    if (!where) return
    state.setSummary(null)
    state.setWhere(where)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="grid-summary">
      <SummaryLine onShowRows={() => state.setSummary(null)} truncated={Boolean(result?.truncated)} />
      <div className="table-sheet table-sheet-frame min-h-0 flex-1 overflow-auto" data-theme="daylight">
        {summary.isError && !result ? (
          <GridLoadFailed error={summary.error} narrowed={state.narrowed} onRetry={() => void summary.refetch()} />
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 bg-[color:var(--sheet-header-bg)]">
              <tr>
                {(result?.columns ?? []).map((output) => (
                  <th className={`h-[34px] border-b border-r border-b-[color:var(--sheet-header-edge)]
                    border-r-[color:var(--sheet-gridline)] px-2.5 text-[13px] font-semibold
                    text-[color:var(--sheet-header-ink)]
                    ${output.source === 'metric' ? 'text-right' : 'text-left'}`} key={output.key} scope="col">
                    {heading(output)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result ? result.groups.map((group, index) => (
                <tr className="cursor-pointer hover:bg-[color:var(--sheet-row-hover)]" key={index}
                  onClick={() => openGroup(group)}
                  onKeyDown={(event) => { if (event.key === 'Enter') openGroup(group) }}
                  tabIndex={0} title={t('summary.openGroup')}>
                  {result.columns.map((output) => (
                    <td className={`h-8 border-b border-r border-[color:var(--sheet-gridline)] px-2.5 text-[13px]
                      text-[color:var(--sheet-ink)]
                      ${output.source === 'metric' ? 'text-right tabular-nums' : ''}`} key={output.key}>
                      {summaryText(output, group[output.key], columns, locale, yesNo)}
                    </td>
                  ))}
                </tr>
              )) : Array.from({ length: 8 }, (_, index) => (
                <tr key={index}><td className="h-8 border-b border-[color:var(--sheet-gridline)] px-2.5">
                  <SkeletonBlock as="span" className="block h-3 w-2/5" />
                </td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
