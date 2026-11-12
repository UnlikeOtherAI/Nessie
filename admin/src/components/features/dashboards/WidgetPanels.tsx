/**
 * The non-chart renderers: stat, table, status.
 *
 * Values remain React text nodes. A table column can explicitly bind a
 * separate HTTP(S) destination; unbound or unsafe URLs remain plain text.
 */

import { faArrowDown, faArrowUp } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { dashboardResultForView } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type {
  DashboardCell,
  DashboardResultDataset,
  StatWidgetSchema,
  StatusWidgetSchema,
  TableColumnBindingSchema,
  TableWidgetSchema,
} from '@nessie/schemas'
import type { z } from 'zod'
import { Pill } from '../../primitives/Pill'
import { DataTable } from '../../shared/DataTable'
import { Sparkline } from './WidgetSparkline'
import { tableColumnLayout } from './widget-table-layout'
import {
  formatCell, formatNumber, formatTemporal, markColor, tableLinkHref, tonePill, toneTextClass,
} from './widget-format'

type StatWidget = z.infer<typeof StatWidgetSchema>
type TableWidget = z.infer<typeof TableWidgetSchema>
type StatusWidget = z.infer<typeof StatusWidgetSchema>
type TableColumn = z.infer<typeof TableColumnBindingSchema>

type IndexedDashboardRow = { values: DashboardResultDataset['rows'][number]; index: number }

/** The newest row is the current value; a stat reads the tail of a series. */
const latestRow = (dataset: DashboardResultDataset) => dataset.rows[dataset.rows.length - 1]

export const StatWidgetView = ({
  widget,
  dataset,
}: {
  widget: StatWidget
  dataset: DashboardResultDataset
}) => {
  dataset = dashboardResultForView(widget, dataset)
  const { t } = useTranslation('dashboards')
  const row = latestRow(dataset)
  const value = typeof row?.[widget.binding.value] === 'number'
    ? (row[widget.binding.value] as number)
    : null
  const delta = dataset.result?.delta ?? null

  // Direction-goodness, not raw sign: a fall in error rate is good news, and
  // painting it red would be actively misleading.
  const improving = delta === null
    ? null
    : widget.binding.higherIsBetter
      ? delta >= 0
      : delta <= 0
  const change = delta === null ? null : formatNumber(Math.abs(delta), { kind: 'percent', precision: 1 })

  const trend = dataset.result?.trend ?? []

  return (
    <div className="dashboard-stat">
      <div className="dashboard-stat-value-row">
        <span
          className={['dashboard-stat-value', toneTextClass[widget.presentation.tone]].join(' ')}
          data-testid="stat-value"
        >
          {value === null ? '—' : formatNumber(value, widget.format)}
        </span>
        {delta !== null && change !== null ? (
          <Pill
            className="shrink-0 gap-1"
            data-testid="stat-change"
            radius="chip"
            size="sm"
            title={t(delta >= 0 ? 'change_up' : 'change_down', { change })}
            tone={improving ? 'success' : 'danger'}
            uppercase={false}
          >
            <FontAwesomeIcon aria-hidden className="h-2.5 w-2.5" icon={delta >= 0 ? faArrowUp : faArrowDown} />
            <span className="sr-only">{t(delta >= 0 ? 'change_up' : 'change_down', { change })}</span>
            <span aria-hidden>{change}</span>
          </Pill>
        ) : null}
      </div>
      {widget.presentation.detail ? (
        <div className="dashboard-stat-detail" title={widget.presentation.detail}>
          {widget.presentation.detail}
        </div>
      ) : null}
      <Sparkline color={markColor(widget.presentation.tone)} label={t('stat_trend')} values={trend} />
    </div>
  )
}

const linkClass = 'inline-flex min-h-11 max-w-full items-center font-medium text-[color:var(--lnk)] '
  + 'hover:underline focus-visible:underline sm:min-h-0'

const TableCell = ({
  column,
  href,
  max,
  text,
  value,
}: {
  column: TableColumn
  href: string | null
  /** The column's largest value, for a `bar` cell. */
  max: number
  text: string
  value: DashboardCell
}) => {
  const content = href ? (
    <a className={linkClass} href={href} rel="noopener noreferrer" target="_blank">
      <span className="truncate">{text}</span>
    </a>
  ) : text
  if (value === null) return content
  if (column.display === 'badge') {
    return (
      <Pill
        className="max-w-full truncate"
        radius="chip"
        size="sm"
        tone={tonePill[column.tones?.[String(value)] ?? 'neutral']}
        uppercase={false}
      >
        {content}
      </Pill>
    )
  }
  if (column.display === 'bar' && typeof value === 'number') {
    const share = max > 0 ? Math.max(0, Math.min(value / max, 1)) : 0
    return (
      <span className="dashboard-cell-bar">
        <span className="min-w-[5ch] text-right tabular-nums">{content}</span>
        <span aria-hidden className="dashboard-cell-bar-track">
          <span className="dashboard-cell-bar-fill" style={{ width: `${share * 100}%` }} />
        </span>
      </span>
    )
  }
  return content
}

export const TableWidgetView = ({
  widget,
  dataset,
}: {
  widget: TableWidget
  dataset: DashboardResultDataset
}) => {
  dataset = dashboardResultForView(widget, dataset)
  const { t } = useTranslation('dashboards')
  const { binding } = widget
  // A datetime column renders as a readable date, not a raw ISO string. The
  // declared column type is what decides — the author picks no format for it.
  const columnTypes = new Map(dataset.columns.map((column) => [column.key, column.type]))
  const render = (key: string, value: Parameters<typeof formatCell>[0], format?: Parameters<typeof formatCell>[1]) =>
    columnTypes.get(key) === 'datetime' && typeof value === 'string'
      ? formatTemporal(value)
      : formatCell(value, format)
  const rows = dataset.rows
  const visible = rows.map((values, index) => ({ values, index }))
  const totalRows = dataset.result?.totalRows ?? rows.length
  const columnMax = new Map(Object.entries(dataset.result?.columnMax ?? {}))
  const layout = tableColumnLayout(binding.columns.map((column) => ({
    label: column.label,
    texts: visible.map((row) => render(column.key, row.values[column.key] ?? null, column.format)),
    ...(column.display ? { display: column.display } : {}),
  })))

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DataTable<IndexedDashboardRow>
        columns={binding.columns.map((column, position) => ({
          key: column.key,
          header: column.label,
          ...(layout.widths[position] ? { width: layout.widths[position] } : {}),
          // Numbers line up on the right so their magnitudes compare at a glance;
          // a bar cell carries its own alignment.
          ...(columnTypes.get(column.key) === 'number' && !column.display ? { align: 'right' as const } : {}),
          render: (row) => {
            const value = row.values[column.key] ?? null
            const text = render(column.key, value, column.format)
            const href = column.linkTo && value !== null && text.trim()
              ? tableLinkHref(row.values[column.linkTo] ?? null) : null
            const max = columnMax.get(column.key) ?? 0
            return <TableCell column={column} href={href} max={max} text={text} value={value} />
          },
          title: (row) => render(column.key, row.values[column.key] ?? null, column.format),
        }))}
        expandable
        label={widget.presentation.title ?? t('dashboardTable')}
        layout="fixed"
        minWidth={`${layout.floor}px`}
        presentation="embedded"
        rowKey={(row) => String(row.index)}
        rows={visible}
        viewportClassName="min-h-0 flex-1"
      />
      {totalRows > visible.length ? (
        <div className="px-2 pt-1.5 text-[11px] text-[color:var(--tx3)]">
          {t('moreRows', { count: totalRows - visible.length })}
        </div>
      ) : null}
    </div>
  )
}

const STATE_TONE: Record<'ok' | 'warning' | 'failing' | 'unknown', { labelKey: string; dot: string }> = {
  ok: { labelKey: 'status_ok', dot: 'var(--executing)' },
  warning: { labelKey: 'status_warning', dot: 'var(--warning)' },
  failing: { labelKey: 'status_failing', dot: 'var(--danger)' },
  unknown: { labelKey: 'status_unknown', dot: 'var(--tx3)' },
}

export const StatusWidgetView = ({
  widget,
  dataset,
}: {
  widget: StatusWidget
  dataset: DashboardResultDataset
}) => {
  dataset = dashboardResultForView(widget, dataset)
  const { t } = useTranslation('dashboards')
  const row = latestRow(dataset)
  const mapped = dataset.result?.state ?? 'unknown'
  const tone = STATE_TONE[mapped]
  const since = widget.binding.since ? row?.[widget.binding.since] : null

  return (
    <div className="flex h-full flex-col justify-center gap-0.5">
      <span className="flex min-w-0 items-center gap-2.5" data-status={mapped} data-testid="status-state">
        {/* The word carries the state; the dot only repeats it in colour. */}
        <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: tone.dot }} />
        <span className="truncate text-2xl font-semibold leading-8 tracking-tight text-[color:var(--tx)]">
          {t(tone.labelKey)}
        </span>
      </span>
      {since ? (
        <span className="truncate pl-5 text-xs text-[color:var(--tx3)]">
          {t('since')} {typeof since === 'string' ? formatTemporal(since) : formatCell(since)}
        </span>
      ) : null}
    </div>
  )
}
