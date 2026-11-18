import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableCellValue, TableFooterSummary, TableQuery } from '@nessie/schemas'
import { ContextMenu } from '../../../overlays/ContextMenu'
import type { ContextMenuAnchor } from '../../../overlays/useContextMenu'
import { useTableQuery } from '../api'
import { formatCount } from '../present'
import { formatCell, formatNumber, withUnit } from './cell-format'
import { columnType, isDateType, type GridColumn } from './column-types'
import {
  buildFooterQuery, footerChoices, footerIsCount, footerValue,
} from './footer-query'
import { FOOTER_HEIGHT, GRID_LAYERS, GUTTER_WIDTH, stickyStyle } from './grid-geometry'

type GridFooterProps = {
  tableId: string
  rowsQuery: TableQuery
  columns: readonly GridColumn[]
  widths: readonly number[]
  footer: Readonly<Record<string, TableFooterSummary>>
  onChoose: (column: GridColumn, summary: TableFooterSummary) => void
  /** How many rows the filter and search leave. */
  shown: number | null
  locale: string
  yesNo: { yes: string; no: string }
}

/** The word for a footer choice: dates say Earliest and Latest where numbers say Lowest and Highest. */
const choiceKey = (column: GridColumn, summary: TableFooterSummary): string => {
  if (isDateType(columnType(column)) && summary === 'min') return 'earliest'
  if (isDateType(columnType(column)) && summary === 'max') return 'latest'
  return summary
}

/** A footer's figure: a count of rows as a plain number, anything else in the column's own form. */
const footerText = (
  column: GridColumn, summary: TableFooterSummary, value: TableCellValue | undefined, locale: string,
  yesNo: { yes: string; no: string },
): string => {
  if (value === undefined || value === null) return ''
  if (footerIsCount(summary)) return formatCount(Number(value))
  if (summary === 'avg') {
    const unit = column.kind === 'decimal' || column.kind === 'integer' ? column.options.unit : undefined
    const scale = column.kind === 'decimal' ? column.options.scale : undefined
    return withUnit(formatNumber(value as number | string, locale, scale ?? 2), unit)
  }
  return formatCell(column, value, locale, yesNo)
}

/**
 * The line at the foot of the grid: "Add a total" until one is set, then "Of
 * the 312 rows showing:", and under each column the total a person picked.
 * The figures come from one aggregate the server runs over the same filter
 * and search as the rows. docs/plans/2026-11-17-team-databases/interface.md → "Footer"
 */
export const GridFooter = (props: GridFooterProps) => {
  const { t } = useTranslation('tablesGrid')
  const { columns, footer, locale, onChoose, shown, widths, yesNo } = props
  const plan = useMemo(() => buildFooterQuery(props.rowsQuery, columns, footer), [columns, footer, props.rowsQuery])
  const totals = useTableQuery(props.tableId, plan?.query ?? null)
  const groups = totals.data?.mode === 'aggregate' ? totals.data.groups : undefined
  const [menu, setMenu] = useState<{ column: GridColumn; anchor: ContextMenuAnchor } | null>(null)
  const returnRef = useRef<HTMLElement | null>(null)
  const label = plan && shown !== null
    ? t('footer.of', { count: shown, formatted: formatCount(shown) }) : t('footer.addTotal')

  const cell = (column: GridColumn, index: number) => {
    const summary = footer[column.key] ?? 'none'
    const value = footerValue(groups, plan, column.key)
    const text = summary === 'none' ? '' : footerText(column, summary, value, locale, yesNo)
    return (
      <button aria-label={t('footer.menu', { name: column.name })}
        className="flex h-full min-w-0 flex-1 items-center justify-end gap-1.5 truncate px-2.5 text-xs
          text-[color:var(--sheet-header-ink)] hover:bg-[color:var(--sheet-header-hover)]"
        data-testid={`footer-${column.key}`}
        onClick={(event) => {
          returnRef.current = event.currentTarget
          setMenu({ column, anchor: { kind: 'element', ref: returnRef } })
        }}
        type="button">
        {summary !== 'none' ? (
          <>
            <span className="text-[color:var(--sheet-ink-muted)]">
              {t(`footer.choices.${choiceKey(column, summary)}`)}
            </span>
            <span className="truncate font-semibold tabular-nums text-[color:var(--sheet-ink)]">
              {totals.isError ? '–' : text}
            </span>
          </>
        ) : index === 0 ? null : (
          <span className="text-[color:var(--sheet-ink-muted)] opacity-0 group-hover/footer:opacity-100">+</span>
        )}
      </button>
    )
  }

  const first = columns[0]
  return (
    <div className="group/footer sticky bottom-0 flex w-max min-w-full border-t
      border-[color:var(--sheet-header-edge)]"
      data-testid="grid-footer" role="row" style={{ height: FOOTER_HEIGHT, zIndex: GRID_LAYERS.header }}>
      <div className="flex shrink-0 items-center border-r border-[color:var(--sheet-header-edge)]
        bg-[color:var(--sheet-header-bg)]"
        style={{ width: GUTTER_WIDTH + (widths[0] ?? 0), ...stickyStyle(0, 'header') }}>
        <span className="min-w-0 shrink truncate px-3 text-xs font-medium text-[color:var(--sheet-ink-muted)]"
          title={label}>{label}</span>
        {first ? cell(first, 0) : null}
      </div>
      {columns.slice(1).map((column, offset) => (
        <div className="flex shrink-0 items-center border-r border-[color:var(--sheet-gridline)]
          bg-[color:var(--sheet-header-bg)]"
          key={column.id} style={{ width: widths[offset + 1] }}>
          {cell(column, offset + 1)}
        </div>
      ))}
      <div className="flex-1 bg-[color:var(--sheet-header-bg)]" />
      <ContextMenu
        anchor={menu?.anchor ?? null}
        items={menu ? footerChoices(menu.column).map((summary) => ({
          kind: 'radio' as const, id: summary, label: t(`footer.choices.${choiceKey(menu.column, summary)}`),
          checked: (footer[menu.column.key] ?? 'none') === summary,
          onSelect: () => onChoose(menu.column, summary),
        })) : []}
        label={menu ? t('footer.menu', { name: menu.column.name }) : ''}
        onClose={() => setMenu(null)}
        returnFocusRef={returnRef}
      />
    </div>
  )
}
