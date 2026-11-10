/**
 * The non-chart renderers: stat, table, status.
 *
 * Values remain React text nodes. A table column can explicitly bind a
 * separate HTTP(S) destination; unbound or unsafe URLs remain plain text.
 */

import { useTranslation } from 'react-i18next'
import type {
  DashboardDataset,
  StatWidgetSchema,
  StatusWidgetSchema,
  TableWidgetSchema,
} from '@nessie/schemas'
import type { z } from 'zod'
import { Pill, type PillTone } from '../../primitives/Pill'
import { DataTable } from '../../shared/DataTable'
import { DashboardMetricIcon } from './DashboardMetricIcon'
import { formatCell, formatNumber, formatTemporal, tableLinkHref, toneTextClass } from './widget-format'

type StatWidget = z.infer<typeof StatWidgetSchema>
type TableWidget = z.infer<typeof TableWidgetSchema>
type StatusWidget = z.infer<typeof StatusWidgetSchema>

type IndexedDashboardRow = { values: DashboardDataset['rows'][number]; index: number }

/** The newest row is the current value; a stat reads the tail of a series. */
const latestRow = (dataset: DashboardDataset) => dataset.rows[dataset.rows.length - 1]

export const StatWidgetView = ({
  widget,
  dataset,
}: {
  widget: StatWidget
  dataset: DashboardDataset
}) => {
  const { t } = useTranslation('dashboards')
  const row = latestRow(dataset)
  const value = typeof row?.[widget.binding.value] === 'number'
    ? (row[widget.binding.value] as number)
    : null
  const previous = widget.binding.compareTo && typeof row?.[widget.binding.compareTo] === 'number'
    ? (row[widget.binding.compareTo] as number)
    : null

  const delta = value !== null && previous !== null && previous !== 0
    ? (value - previous) / Math.abs(previous)
    : null

  // Direction-goodness, not raw sign: a fall in error rate is good news, and
  // painting it red would be actively misleading.
  const improving = delta === null
    ? null
    : widget.binding.higherIsBetter
      ? delta >= 0
      : delta <= 0

  return (
    <div className="relative flex h-full flex-col justify-center">
      {widget.options.icon ? (
        <span
          aria-label={t('metric', { icon: widget.options.icon })}
          className="absolute right-0 top-0 flex h-8 w-8 items-center justify-center rounded-full bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]"
          data-testid="stat-icon"
        >
          <DashboardMetricIcon className="h-3.5 w-3.5" icon={widget.options.icon} />
        </span>
      ) : null}
      <div
        className={[
          'truncate text-3xl font-semibold tabular-nums',
          toneTextClass[widget.presentation.tone],
        ].join(' ')}
        data-testid="stat-value"
      >
        {value === null ? '—' : formatNumber(value, widget.format)}
      </div>
      {delta !== null ? (
        <div
          className={[
            'mt-1 text-xs font-medium',
            improving ? 'text-[color:var(--success-text)]' : 'text-[color:var(--danger-text)]',
          ].join(' ')}
        >
          {delta >= 0 ? '▲' : '▼'} {formatNumber(Math.abs(delta), { kind: 'percent', precision: 1 })}
        </div>
      ) : null}
      {widget.presentation.detail ? (
        <div className="mt-1 truncate text-xs text-[color:var(--tx3)]">
          {widget.presentation.detail}
        </div>
      ) : null}
    </div>
  )
}

export const TableWidgetView = ({
  widget,
  dataset,
}: {
  widget: TableWidget
  dataset: DashboardDataset
}) => {
  const { t } = useTranslation('dashboards')
  const { binding } = widget
  // A datetime column renders as a readable date, not a raw ISO string. The
  // declared column type is what decides — the author picks no format for it.
  const columnTypes = new Map(dataset.columns.map((column) => [column.key, column.type]))
  const render = (key: string, value: Parameters<typeof formatCell>[0], format?: Parameters<typeof formatCell>[1]) =>
    columnTypes.get(key) === 'datetime' && typeof value === 'string'
      ? formatTemporal(value)
      : formatCell(value, format)
  const rows = [...dataset.rows]
  if (binding.sort) {
    const { key, direction } = binding.sort
    rows.sort((left, right) => {
      const a = left[key]
      const b = right[key]
      if (typeof a === 'number' && typeof b === 'number') {
        return direction === 'asc' ? a - b : b - a
      }
      const result = String(a ?? '').localeCompare(String(b ?? ''))
      return direction === 'asc' ? result : -result
    })
  }
  const visible = rows.slice(0, binding.maxRows).map((values, index) => ({ values, index }))

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DataTable<IndexedDashboardRow>
        columns={binding.columns.map((column) => ({
          key: column.key,
          header: column.label,
          render: (row) => {
            const value = row.values[column.key] ?? null
            const text = render(column.key, value, column.format)
            const href = column.linkTo && value !== null && text.trim()
              ? tableLinkHref(row.values[column.linkTo] ?? null) : null
            return href ? (
              <a className="inline-flex min-h-11 max-w-full items-center text-[color:var(--accent)] underline underline-offset-2 sm:min-h-0"
                href={href} target="_blank" rel="noopener noreferrer"><span className="truncate">{text}</span></a>
            ) : text
          },
          title: (row) => render(column.key, row.values[column.key] ?? null, column.format),
        }))}
        expandable
        label={widget.presentation.title ?? t('dashboardTable')}
        presentation="embedded"
        rowKey={(row) => String(row.index)}
        rows={visible}
        viewportClassName="min-h-0 flex-1"
      />
      {rows.length > visible.length ? (
        <div className="px-2 py-1.5 text-[11px] text-[color:var(--tx3)]">
          {t('moreRows', { count: rows.length - visible.length })}
        </div>
      ) : null}
    </div>
  )
}

const STATE_TONE: Record<'ok' | 'warning' | 'failing' | 'unknown', { labelKey: string; tone: PillTone }> = {
  ok: { labelKey: 'status_ok', tone: 'success' },
  warning: { labelKey: 'status_warning', tone: 'warning' },
  failing: { labelKey: 'status_failing', tone: 'danger' },
  unknown: { labelKey: 'status_unknown', tone: 'muted' },
}

export const StatusWidgetView = ({
  widget,
  dataset,
}: {
  widget: StatusWidget
  dataset: DashboardDataset
}) => {
  const { t } = useTranslation('dashboards')
  const row = latestRow(dataset)
  const raw = row?.[widget.binding.state]
  // Mapped through the author's declared vocabulary — a lookup, never a guess
  // at what a value means.
  const mapped = raw === null || raw === undefined
    ? 'unknown'
    : (widget.binding.stateMap[String(raw)] ?? 'unknown')
  const tone = STATE_TONE[mapped]
  const since = widget.binding.since ? row?.[widget.binding.since] : null

  return (
    <div className="flex h-full flex-col justify-center gap-1.5">
      <span className="w-fit" data-testid="status-state">
        <Pill radius="chip" tone={tone.tone} uppercase={false}>
          {t(tone.labelKey)}
        </Pill>
      </span>
      {since ? (
        <span className="text-xs text-[color:var(--tx3)]">
          {t('since')} {typeof since === 'string' ? formatTemporal(since) : formatCell(since)}
        </span>
      ) : null}
    </div>
  )
}
