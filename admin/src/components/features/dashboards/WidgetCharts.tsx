/**
 * The chart renderers: timeseries and bar.
 *
 * Recharts renders SVG, and SVG presentation attributes accept `var(--token)`
 * directly — so a theme switch repaints these charts with no JS and no
 * getComputedStyle snapshot to go stale. That is the whole reason this library
 * was chosen over a canvas renderer.
 *
 * Nothing an author wrote reaches Recharts as configuration. The component
 * receives a validated projection and passes only numbers, plain strings, and
 * renderer-owned props and components (`widget-chart-chrome.tsx`).
 */

import { useId } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type {
  BarWidgetSchema,
  DashboardDataset,
  TimeseriesWidgetSchema,
} from '@nessie/schemas'
import type { z } from 'zod'
import { aggregateCategories, sortCategories } from './dashboard-chart-data'
import { RankedBars } from './WidgetRankedBars'
import {
  AXIS_TICK, CHART_MARGIN, ChartLayout, GRID_STROKE, SeriesLegend, WidgetTooltip, allIntegers, axisGutter, axisTicks,
} from './widget-chart-chrome'
import { formatAxisDate, markColor, seriesColor } from './widget-format'

type TimeseriesWidget = z.infer<typeof TimeseriesWidgetSchema>
type BarWidget = z.infer<typeof BarWidgetSchema>

/** A bar is a mark, not a block: capped, so a short series does not turn into slabs. */
const MAX_BAR = 24
const RING = { stroke: 'var(--panel)', strokeWidth: 2 } as const

const numbersOf = (rows: Record<string, unknown>[], keys: string[], stacked: boolean): number[] =>
  rows.flatMap((row) => {
    const values = keys.flatMap((key) => (typeof row[key] === 'number' ? [row[key] as number] : []))
    // A stack's ticks run to its total, so the gutter is sized for the total.
    return stacked ? [values.reduce((sum, value) => sum + value, 0), ...values] : values
  })

/** The last point of a single line, drawn so the eye lands on "now". */
const endDot = (count: number, color: string) =>
  ({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) => (
    index === count - 1 && typeof cx === 'number' && typeof cy === 'number'
      ? <circle cx={cx} cy={cy} fill={color} key={`end-${index}`} r={4} {...RING} />
      : <g key={`point-${index}`} />
  )

const shorten = (label: string, limit: number): string =>
  label.length > limit ? `${label.slice(0, limit - 1)}…` : label

export const TimeseriesWidgetView = ({
  widget,
  dataset,
}: {
  widget: TimeseriesWidget
  dataset: DashboardDataset
}) => {
  const { binding, options, presentation, format } = widget
  const gradient = useId().replace(/[^a-zA-Z0-9]/g, '')
  const rows = dataset.rows.map((row) => ({
    ...row,
    __x: row[binding.x],
  }))
  const keys = binding.series.map((series) => series.key)
  const values = numbersOf(rows, keys, options.stacked)
  const single = binding.series.length === 1
  // One series takes the widget's tone where it says something about state;
  // several are told apart by the palette's fixed order.
  const colorOf = (index: number): string => (single ? markColor(presentation.tone) : seriesColor(index))

  const Chart = options.shape === 'column' ? BarChart : options.shape === 'area' ? AreaChart : LineChart
  // One series is named by the card's title; two or more are never told apart
  // by colour alone, whatever the author left the legend set to.
  const legend = single ? undefined : (
    <SeriesLegend
      entries={binding.series.map((series, index) => ({ label: series.label, color: seriesColor(index) }))}
      stacked={presentation.legend === 'right'}
    />
  )

  return (
    <ChartLayout legend={legend} side={presentation.legend === 'right'}>
      <ResponsiveContainer height="100%" width="100%">
        <Chart data={rows} margin={CHART_MARGIN}>
          {options.shape === 'area' ? (
            <defs>
              {binding.series.map((series, index) => (
                <linearGradient id={`${gradient}-${index}`} key={series.key} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={colorOf(index)} stopOpacity={options.stacked ? 0.28 : 0.22} />
                  <stop offset="100%" stopColor={colorOf(index)} stopOpacity={options.stacked ? 0.28 : 0.02} />
                </linearGradient>
              ))}
            </defs>
          ) : null}
          <CartesianGrid stroke={GRID_STROKE} vertical={false} />
          <XAxis
            axisLine={{ stroke: GRID_STROKE }}
            dataKey="__x"
            interval="preserveStartEnd"
            minTickGap={28}
            tick={AXIS_TICK}
            tickFormatter={(value) => formatAxisDate(value as string)}
            tickLine={false}
            tickMargin={6}
          />
          <YAxis
            allowDecimals={!allIntegers(values)}
            axisLine={false}
            tick={AXIS_TICK}
            tickCount={4}
            tickFormatter={axisTicks(values, format)}
            tickLine={false}
            width={axisGutter(values, format)}
          />
          <Tooltip
            content={<WidgetTooltip format={format} temporal />}
            cursor={options.shape === 'column' ? { fill: 'var(--overlay-weak)' } : { stroke: 'var(--border-strong)' }}
          />
          {binding.series.map((series, index) => {
            const color = colorOf(index)
            if (options.shape === 'column') {
              return (
                <Bar
                  key={series.key}
                  dataKey={series.key}
                  fill={color}
                  isAnimationActive={false}
                  maxBarSize={MAX_BAR}
                  name={series.label}
                  radius={options.stacked ? 0 : [4, 4, 0, 0]}
                  stackId={options.stacked ? 'stack' : undefined}
                />
              )
            }
            const shared = {
              activeDot: { r: 4, ...RING },
              dataKey: series.key,
              dot: single ? endDot(rows.length, color) : false,
              isAnimationActive: false,
              name: series.label,
              stroke: color,
              strokeLinecap: 'round' as const,
              strokeLinejoin: 'round' as const,
              strokeWidth: 2,
              type: options.curve,
            }
            return options.shape === 'area' ? (
              <Area
                key={series.key}
                {...shared}
                fill={`url(#${gradient}-${index})`}
                stackId={options.stacked ? 'stack' : undefined}
              />
            ) : (
              <Line key={series.key} {...shared} />
            )
          })}
        </Chart>
      </ResponsiveContainer>
    </ChartLayout>
  )
}

export const BarWidgetView = ({
  widget,
  dataset,
}: {
  widget: BarWidget
  dataset: DashboardDataset
}) => {
  const { binding, options, presentation, format } = widget
  const primary = binding.series[0]
  const keys = binding.series.map((series) => series.key)

  // Plotting one bar per input ROW would repeat a category as many times as it
  // appears in the source. Aggregation is shared with the donut renderer.
  const grouped = aggregateCategories(dataset, binding.category, keys)
  const sorted = primary
    ? sortCategories(grouped, binding.category, primary.key, binding.sort)
    : grouped
  const rows = sorted.slice(0, binding.limit)
  const horizontal = options.orientation === 'horizontal'
  const single = binding.series.length === 1

  if (horizontal && single && primary) {
    return (
      <RankedBars
        categoryKey={binding.category}
        color={markColor(presentation.tone)}
        format={format}
        rows={rows}
        valueKey={primary.key}
      />
    )
  }

  const values = numbersOf(rows, keys, options.stacked)
  const colorOf = (index: number): string => (single ? markColor(presentation.tone) : seriesColor(index))
  const longest = rows.reduce((length, row) => Math.max(length, String(row[binding.category] ?? '').length), 0)
  const numberAxis = {
    allowDecimals: !allIntegers(values),
    axisLine: false,
    tick: AXIS_TICK,
    tickCount: 4,
    tickFormatter: axisTicks(values, format),
    tickLine: false,
    type: 'number' as const,
  }
  const categoryAxis = {
    axisLine: { stroke: GRID_STROKE },
    dataKey: binding.category,
    tick: AXIS_TICK,
    tickFormatter: (value: number | string) => shorten(String(value), horizontal ? 18 : 12),
    tickLine: false,
    type: 'category' as const,
  }
  const legend = single ? undefined : (
    <SeriesLegend
      entries={binding.series.map((series, index) => ({ label: series.label, color: seriesColor(index) }))}
      stacked={presentation.legend === 'right'}
    />
  )

  return (
    <ChartLayout legend={legend} side={presentation.legend === 'right'}>
      <ResponsiveContainer height="100%" width="100%">
        <BarChart data={rows} layout={horizontal ? 'vertical' : 'horizontal'} margin={CHART_MARGIN}>
          <CartesianGrid horizontal={!horizontal} stroke={GRID_STROKE} vertical={horizontal} />
          {horizontal ? (
            <>
              <XAxis {...numberAxis} />
              <YAxis {...categoryAxis} width={Math.max(40, Math.ceil(Math.min(longest, 18) * 6.4) + 10)} />
            </>
          ) : (
            <>
              <XAxis {...categoryAxis} interval={0} tickMargin={6} />
              <YAxis {...numberAxis} width={axisGutter(values, format)} />
            </>
          )}
          <Tooltip content={<WidgetTooltip format={format} />} cursor={{ fill: 'var(--overlay-weak)' }} />
          {binding.series.map((series, index) => (
            <Bar
              key={series.key}
              dataKey={series.key}
              fill={colorOf(index)}
              isAnimationActive={false}
              maxBarSize={MAX_BAR}
              name={series.label}
              radius={options.stacked ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]}
              stackId={options.stacked ? 'stack' : undefined}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartLayout>
  )
}
