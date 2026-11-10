/**
 * Additional closed dashboard charts: composition, target progress, and
 * correlation. They receive typed widget definitions and normalized datasets
 * only—never a chart-library configuration written by a dashboard author.
 */

import { useTranslation } from 'react-i18next'
import {
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type {
  DashboardDataset,
  DonutWidgetSchema,
  GaugeWidgetSchema,
  ScatterWidgetSchema,
} from '@nessie/schemas'
import type { z } from 'zod'
import { aggregateCategories, sortCategories } from './dashboard-chart-data'
import {
  AXIS_TICK, CHART_MARGIN, ChartLayout, GRID_STROKE, SeriesLegend, WidgetTooltip, allIntegers, axisGutter, axisTicks,
} from './widget-chart-chrome'
import {
  SERIES_COLOR_COUNT,
  formatAxisNumber,
  formatNumber,
  markColor,
  seriesColor,
} from './widget-format'

type DonutWidget = z.infer<typeof DonutWidgetSchema>
type GaugeWidget = z.infer<typeof GaugeWidgetSchema>
type ScatterWidget = z.infer<typeof ScatterWidgetSchema>

const SURFACE_GAP = { stroke: 'var(--panel)', strokeWidth: 2 } as const

export const DonutWidgetView = ({
  widget,
  dataset,
}: {
  widget: DonutWidget
  dataset: DashboardDataset
}) => {
  const { t } = useTranslation('dashboards')
  const { binding, presentation, format } = widget
  const ranked = sortCategories(
    aggregateCategories(dataset, binding.category, [binding.value]),
    binding.category,
    binding.value,
    binding.sort,
  )
    .filter((row) => Number(row[binding.value] ?? 0) > 0)
    .slice(0, binding.limit)

  if (ranked.length === 0) {
    return (
      <div
        className="flex h-full items-center justify-center text-center text-xs text-[color:var(--tx3)]"
        data-testid="donut-empty"
      >
        {t('noPositiveValues')}
      </div>
    )
  }

  // The palette has a fixed number of colours and a ninth is never invented:
  // past it the smallest slices fold into one neutral "Other".
  const kept = ranked.length > SERIES_COLOR_COUNT ? ranked.slice(0, SERIES_COLOR_COUNT - 1) : ranked
  const folded = ranked.slice(kept.length).reduce((sum, row) => sum + Number(row[binding.value] ?? 0), 0)
  const slices = [
    ...kept.map((row, index) => ({
      label: String(row[binding.category] ?? '—'), value: Number(row[binding.value] ?? 0), color: seriesColor(index),
    })),
    ...(folded > 0 ? [{ label: t('other'), value: folded, color: 'var(--chart-other)' }] : []),
  ]
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  const side = presentation.legend === 'right'

  return (
    <ChartLayout
      legend={(
        <SeriesLegend
          entries={slices.map((slice) => ({
            label: slice.label,
            color: slice.color,
            // Beside the ring there is room for the figures; under it, names only.
            ...(side ? { value: formatNumber(slice.value / total, { kind: 'percent', precision: 0 }) } : {}),
          }))}
          stacked={side}
        />
      )}
      side={side}
    >
      <div className="relative h-full w-full">
        <ResponsiveContainer height="100%" width="100%">
          <PieChart>
            <Pie
              cornerRadius={2}
              data={slices}
              dataKey="value"
              endAngle={-270}
              innerRadius="66%"
              isAnimationActive={false}
              nameKey="label"
              outerRadius="96%"
              startAngle={90}
              {...SURFACE_GAP}
            >
              {slices.map((slice) => <Cell fill={slice.color} key={slice.label} />)}
            </Pie>
            <Tooltip content={<WidgetTooltip format={format} />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-lg font-semibold leading-6 text-[color:var(--tx)]" data-testid="donut-total">
            {formatAxisNumber(total, format)}
          </span>
          <span className="text-[11px] leading-4 text-[color:var(--tx3)]">{t('total')}</span>
        </div>
      </div>
    </ChartLayout>
  )
}

/** The newest row is the current measurement, as it is for a stat card. */
const latestRow = (dataset: DashboardDataset) => dataset.rows[dataset.rows.length - 1]

export const GaugeWidgetView = ({
  widget,
  dataset,
}: {
  widget: GaugeWidget
  dataset: DashboardDataset
}) => {
  const { t } = useTranslation('dashboards')
  const row = latestRow(dataset)
  const value = typeof row?.[widget.binding.value] === 'number'
    ? row[widget.binding.value] as number
    : null
  const target = typeof row?.[widget.binding.target] === 'number'
    ? row[widget.binding.target] as number
    : null
  const ratio = value !== null && target !== null && target > 0
    ? Math.max(0, Math.min(value / target, 1))
    : null

  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center" data-testid="gauge-value">
      <svg
        aria-label={ratio === null ? t('noPositiveTarget') : t('percentOfTarget', { percent: Math.round(ratio * 100) })}
        className="h-full max-h-[150px] min-h-0 w-full"
        role="img"
        viewBox="0 0 160 96"
      >
        <path
          d="M18 82 A62 62 0 0 1 142 82"
          fill="none"
          pathLength="100"
          stroke="var(--overlay)"
          strokeLinecap="round"
          strokeWidth="10"
        />
        {ratio !== null && ratio > 0 ? (
          <path
            d="M18 82 A62 62 0 0 1 142 82"
            fill="none"
            pathLength="100"
            stroke={markColor(widget.presentation.tone)}
            strokeDasharray={`${Math.round(ratio * 100)} 100`}
            strokeLinecap="round"
            strokeWidth="10"
          />
        ) : null}
        <text
          fill="var(--tx)"
          fontSize="24"
          fontWeight="600"
          textAnchor="middle"
          x="80"
          y="68"
        >
          {value === null ? '—' : formatAxisNumber(value, widget.format)}
        </text>
        <text fill="var(--tx3)" fontSize="10" textAnchor="middle" x="80" y="84">
          {target !== null ? t('ofValue', { value: formatAxisNumber(target, widget.format) }) : t('noTarget')}
        </text>
      </svg>
      {ratio !== null ? (
        <span className="shrink-0 text-xs font-medium text-[color:var(--tx2)]">
          {t('targetProgress', { percent: formatNumber(ratio, { kind: 'percent', precision: 0 }) })}
        </span>
      ) : null}
    </div>
  )
}

export const ScatterWidgetView = ({
  widget,
  dataset,
}: {
  widget: ScatterWidget
  dataset: DashboardDataset
}) => {
  const rows = dataset.rows.flatMap((row, index) => {
    const x = row[widget.binding.x]
    const y = row[widget.binding.y]
    if (typeof x !== 'number' || typeof y !== 'number') return []
    return [{
      id: index,
      x,
      y,
      ...(widget.binding.label ? { label: String(row[widget.binding.label] ?? '—') } : {}),
    }]
  })
  const color = markColor(widget.presentation.tone)
  const numberAxis = { axisLine: false, tick: AXIS_TICK, tickCount: 5, tickLine: false, type: 'number' as const }
  const xs = rows.map((row) => row.x)
  const ys = rows.map((row) => row.y)

  return (
    <ChartLayout>
      <ResponsiveContainer height="100%" width="100%">
        <ScatterChart margin={CHART_MARGIN}>
          <CartesianGrid stroke={GRID_STROKE} />
          <XAxis
            {...numberAxis}
            allowDecimals={!allIntegers(xs)}
            dataKey="x"
            name={widget.binding.x}
            tickFormatter={axisTicks(xs, widget.format)}
            tickMargin={6}
          />
          <YAxis
            {...numberAxis}
            allowDecimals={!allIntegers(ys)}
            dataKey="y"
            name={widget.binding.y}
            tickFormatter={axisTicks(ys, widget.format)}
            width={axisGutter(ys, widget.format)}
          />
          <Tooltip content={<WidgetTooltip format={widget.format} />} cursor={{ stroke: 'var(--border-strong)' }} />
          <Scatter
            data={rows}
            fill={color}
            isAnimationActive={false}
            name={widget.presentation.title}
            // The ring is the surface colour, so overlapping points stay countable.
            shape={({ cx, cy }: { cx?: number; cy?: number }) => (
              <circle cx={cx} cy={cy} fill={color} r={5} {...SURFACE_GAP} />
            )}
          />
        </ScatterChart>
      </ResponsiveContainer>
    </ChartLayout>
  )
}
