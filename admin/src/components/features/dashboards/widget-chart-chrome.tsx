/**
 * What every chart shares: the quiet parts.
 *
 * Gridlines and ticks are recessive, a legend names two or more series (one
 * series is already named by the card's title), and the tooltip renders
 * values as React text nodes with our own formatting — so an external string
 * can never become markup inside it. Nothing an author wrote reaches Recharts
 * as configuration: these are renderer-owned props and components only.
 */

import type { ReactNode } from 'react'
import type { NumberFormat } from '@nessie/schemas'
import { formatAxisDate, formatAxisNumber, formatNumber } from './widget-format'

export const AXIS_TICK = { fill: 'var(--tx3)', fontSize: 11 } as const
export const GRID_STROKE = 'var(--sep)'
export const CHART_MARGIN = { top: 8, right: 12, bottom: 0, left: 0 } as const

/**
 * The y-axis gutter, sized to the widest tick it will draw rather than a fixed
 * guess: a fixed 44px clips "£120K" and wastes a third of a narrow card on "4".
 */
export const axisGutter = (values: number[], format?: NumberFormat): number => {
  const scale = axisScale(values)
  const widest = values.reduce((longest, value) =>
    Math.max(longest, formatAxisNumber(value, format, undefined, scale).length), 1)
  return Math.max(24, Math.min(Math.ceil(widest * 6.4) + 10, 76))
}

/** The largest magnitude an axis will draw, which decides how all its ticks are written. */
export const axisScale = (values: number[]): number =>
  values.reduce((largest, value) => Math.max(largest, Math.abs(value)), 0)

/** One tick formatter per axis, so a shortened tick never sits above a full one. */
export const axisTicks = (values: number[], format?: NumberFormat) => {
  const scale = axisScale(values)
  return (value: number | string): string => formatAxisNumber(Number(value), format, undefined, scale)
}

/** Whole numbers get whole ticks: half a crash is not a value anyone counted. */
export const allIntegers = (values: number[]): boolean => values.every((value) => Number.isInteger(value))

export const WidgetTooltip = ({
  active,
  format,
  payload,
  label,
  temporal = false,
}: {
  active?: boolean
  format?: NumberFormat
  payload?: { name?: string; value?: number | string; color?: string }[]
  label?: string | number
  /** The label is a moment on a time axis, shown as a date. */
  temporal?: boolean
}) => {
  if (!active || !payload?.length) return null
  const heading = label === undefined || label === null
    ? ''
    : temporal ? formatAxisDate(label) : String(label)
  return (
    <div
      className="rounded-[var(--radius-sm)] border border-[color:var(--sep)] bg-[color:var(--panel)] px-2.5 py-2 text-xs text-[color:var(--tx)] shadow-lg"
    >
      {heading ? <div className="mb-1 text-[color:var(--tx3)]">{heading}</div> : null}
      {payload.map((entry, index) => (
        <div key={index} className="flex items-center gap-2">
          <span
            aria-hidden
            className="inline-block h-2 w-2 rounded-full"
            style={{ background: entry.color ?? 'var(--tx3)' }}
          />
          <span className="text-[color:var(--tx2)]">{entry.name ?? ''}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums">
            {typeof entry.value === 'number' ? formatNumber(entry.value, format) : String(entry.value ?? '')}
          </span>
        </div>
      ))}
    </div>
  )
}

export type LegendEntry = { label: string; color: string; value?: string }

/**
 * The legend is ours rather than the chart library's, so its text wears text
 * tokens (never the series colour) and it wraps like any other line of the
 * card. `stacked` is the column beside a plot; otherwise it is a row under it.
 */
export const SeriesLegend = ({ entries, stacked = false }: { entries: LegendEntry[]; stacked?: boolean }) => (
  <ul
    className={stacked
      ? 'flex min-w-0 flex-col justify-center gap-1.5 text-xs'
      : 'flex min-w-0 flex-wrap justify-center gap-x-4 gap-y-1 text-[11px]'}
    data-testid="widget-legend"
  >
    {entries.map((entry) => (
      <li className="flex min-w-0 items-center gap-1.5 text-[color:var(--tx2)]" key={entry.label}>
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: entry.color }} />
        <span className="truncate" title={entry.label}>{entry.label}</span>
        {entry.value ? (
          <span className="ml-auto shrink-0 pl-3 font-medium tabular-nums text-[color:var(--tx)]">{entry.value}</span>
        ) : null}
      </li>
    ))}
  </ul>
)

/**
 * A plot with its legend. The plot is the flexible part; `data-dashboard-plot`
 * marks the box a chart actually draws in, which is what the visual journey
 * measures.
 */
export const ChartLayout = ({
  children,
  legend,
  side = false,
}: {
  children: ReactNode
  legend?: ReactNode
  /** Put the legend beside the plot rather than under it. */
  side?: boolean
}) => (
  <div className={side ? 'flex h-full min-h-0 items-stretch gap-4' : 'flex h-full min-h-0 flex-col gap-2'}>
    <div className="min-h-0 min-w-0 flex-1" data-dashboard-plot>{children}</div>
    {legend ? <div className={side ? 'flex w-[42%] max-w-[220px] min-w-0 shrink-0' : 'shrink-0'}>{legend}</div> : null}
  </div>
)
