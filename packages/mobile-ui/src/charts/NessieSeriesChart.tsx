import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { NessieText } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { size, space } from '../theme/tokens.generated'
import {
  chartLabelSlots, chartLayers, chartNameStarts, chartNearest, chartPosition, chartRuns, chartTicks,
} from './chartLayout'
import type { ChartLayer } from './chartLayout'
import { ChartLegend, ChartPoint, ChartStroke, chartColor } from './chartParts'
import type { NessieChartSeries } from './chartParts'

export type NessieSeriesShape = 'line' | 'area' | 'column'
export type NessieSeriesCurve = 'linear' | 'smooth' | 'step'

/**
 * Lines, areas or columns over one ordered axis. A press reads a place's values out, and each place is an
 * element of its own for screen readers. `domain` fixes the axis, such as 0 to 100. `positions` places
 * each category at a fraction of the width, for readings that are not evenly spaced in time. Drawn with
 * views alone, `smooth` is drawn straight and an area as thin columns under its line.
 */
export function NessieSeriesChart(props: {
  label: string
  categories: readonly string[]
  series: readonly NessieChartSeries[]
  shape?: NessieSeriesShape
  curve?: NessieSeriesCurve
  stacked?: boolean
  domain?: readonly [number, number]
  positions?: readonly number[]
  format?: (value: number) => string
  axisFormat?: (value: number) => string
  /** Each category in full for what is read out, where the axis name is short. */
  placeNames?: readonly string[]
}) {
  const { categories, series, shape = 'column', curve = 'linear', stacked = false, format = String } = props
  const palette = useNessiePalette()
  const [width, setWidth] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  const layers = chartLayers(series.map((line) => line.values), categories.length, stacked && shape !== 'line')
  if (!layers.some((layer) => layer.top.some((value) => value != null))) return null
  const ticks = props.domain
    ? [props.domain[0], (props.domain[0] + props.domain[1]) / 2, props.domain[1]]
    : chartTicks(layers.flatMap((layer) => layer.top.filter((value): value is number => value != null)))
  const height = space.s40 * 4
  const count = categories.length
  const across = props.positions?.length === count
    ? props.positions
    : categories.map((_, place) => shape === 'column' ? (place + 0.5) / count
      : count === 1 ? 0.5 : place / (count - 1))
  const y = (value: number) => chartPosition(value, ticks[0] ?? 0, ticks[ticks.length - 1] ?? 1) * height
  const reading = (place: number) => {
    const values = series.flatMap((line) => {
      const value = line.values[place]
      if (value == null || !Number.isFinite(value)) return []
      return [series.length === 1 ? format(value) : `${line.label} ${format(value)}`]
    })
    return `${props.placeNames?.[place] ?? categories[place]}: ${values.join(', ') || '—'}`
  }
  const slots = chartLabelSlots(count, shape === 'column' ? 6 : 4)
  return (
    <View style={{ gap: space.s4 }}>
      <View style={{ flexDirection: 'row', gap: space.s6, direction: 'ltr' }}>
        <View style={{ height, justifyContent: 'space-between', alignItems: 'flex-end' }}>
          {[...ticks].reverse().map((tick) => (
            <NessieText key={tick} variant="micro" color="inkSubtle">
              {(props.axisFormat ?? format)(tick)}
            </NessieText>
          ))}
        </View>
        <View style={{ flex: 1, gap: space.s4 }}>
          <Pressable
            accessible={false}
            onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
            onPress={(event) => {
              const place = chartNearest(event.nativeEvent.locationX / Math.max(width, 1), across)
              setPicked(place === picked ? null : place)
            }}
            style={{ height }}
          >
            <View pointerEvents="none" style={{ flex: 1 }}>
              {ticks.map((tick) => (
                <View
                  key={tick}
                  style={{
                    position: 'absolute', left: 0, right: 0, top: y(tick), height: size.borderWidth,
                    backgroundColor: palette.divider,
                  }}
                />
              ))}
              {width === 0 ? null : shape === 'column'
                ? <Columns layers={layers} series={series} across={across} stacked={stacked} width={width} y={y} />
                : <Lines
                    layers={layers} series={series} across={across} width={width} y={y} step={curve === 'step'}
                    area={shape === 'area'}
                  />}
            </View>
          </Pressable>
          <View
            style={{ position: 'absolute', left: 0, right: 0, top: 0, height, flexDirection: 'row' }}
            pointerEvents="none"
          >
            {categories.map((_, place) => (
              <View key={place} accessible accessibilityLabel={reading(place)} style={{ flex: 1 }} />
            ))}
          </View>
          <AxisNames
            names={slots.map((place) => categories[place] ?? '')}
            centres={slots.map((place) => centre(across[place] ?? 0, width, shape))}
            width={width}
            shared={shape === 'column' && !props.positions && slots.length === count}
          />
        </View>
      </View>
      {series.length > 1 ? <ChartLegend keys={series.map(({ label, tone }) => ({ label, tone }))} /> : null}
      {picked != null && picked < count ? <NessieText variant="caption">{reading(picked)}</NessieText> : null}
    </View>
  )
}

/** Where a place is drawn: a line keeps half a dot clear of both edges. */
function centre(fraction: number, width: number, shape: NessieSeriesShape): number {
  const edge = shape === 'column' ? 0 : space.s4
  return edge + fraction * (width - edge * 2)
}

/** A name stands under its own place. A few columns share the width and shorten a name that is too long. */
function AxisNames(props: { names: readonly string[]; centres: readonly number[]; width: number; shared: boolean }) {
  const [sizes, setSizes] = useState<Record<string, number>>({})
  if (props.shared) {
    return (
      <View style={{ flexDirection: 'row', gap: space.s2 }}>
        {props.names.map((name, index) => (
          <NessieText
            key={index} variant="micro" color="inkSubtle" numberOfLines={1} style={{ flex: 1, textAlign: 'center' }}
          >
            {name}
          </NessieText>
        ))}
      </View>
    )
  }
  const widths = props.names.map((name) => sizes[name])
  const measured = widths.filter((width): width is number => width != null)
  const starts = measured.length === widths.length && props.width > 0
    ? chartNameStarts(props.centres, measured, props.width, space.s8)
    : null
  return (
    <View>
      <NessieText variant="micro" style={{ opacity: 0 }} accessible={false} numberOfLines={1}>{' '}</NessieText>
      {props.names.map((name, index) => (
        <View
          key={index}
          onLayout={(event) => {
            const { width } = event.nativeEvent.layout
            setSizes((before) => (before[name] === width ? before : { ...before, [name]: width }))
          }}
          style={{ position: 'absolute', top: 0, left: starts?.[index] ?? 0, opacity: starts?.[index] == null ? 0 : 1 }}
        >
          <NessieText variant="micro" color="inkSubtle" numberOfLines={1}>{name}</NessieText>
        </View>
      ))}
    </View>
  )
}

type DrawnProps = {
  layers: ChartLayer[]
  series: readonly NessieChartSeries[]
  across: readonly number[]
  width: number
  y: (value: number) => number
}

function Columns({ layers, series, across, width, y, stacked }: DrawnProps & { stacked: boolean }) {
  const palette = useNessiePalette()
  const beside = stacked ? 1 : layers.length
  const bar = Math.min((width / across.length) * 0.7 / beside, space.s24)
  return (
    <>
      {layers.map((layer, index) => layer.top.map((value, place) => {
        if (value == null) return null
        const from = y(layer.base[place] ?? 0)
        const to = y(value)
        const tone = series[index]?.tone ?? 'other'
        return (
          <View
            key={`${index}-${place}`}
            style={{
              position: 'absolute',
              left: (across[place] ?? 0) * width - (bar * beside) / 2 + (stacked ? 0 : bar * index),
              top: Math.min(from, to),
              width: bar,
              height: Math.abs(to - from),
              backgroundColor: chartColor(palette, tone),
            }}
          />
        )
      }))}
    </>
  )
}

function Lines({ layers, series, across, width, y, step, area }: DrawnProps & { step: boolean; area: boolean }) {
  const palette = useNessiePalette()
  const x = (place: number) => centre(across[place] ?? 0, width, 'line')
  return (
    <>
      {layers.map((layer, index) => {
        const color = chartColor(palette, series[index]?.tone ?? 'other')
        return chartRuns(layer.top).map((run) => {
          const points = run.map((place) => ({ x: x(place), y: y(layer.top[place] ?? 0), place }))
          const corners = step
            ? points.flatMap((point, at) => {
              const before = points[at - 1]
              if (!before) return [point]
              const middle = (before.x + point.x) / 2
              return [{ ...point, x: middle, y: before.y }, { ...point, x: middle }, point]
            })
            : points
          return (
            <View key={`${index}-${run[0]}`} style={{ position: 'absolute', left: 0, top: 0 }}>
              {area ? points.map((point) => (
                <View
                  key={`area-${point.place}`}
                  style={{
                    position: 'absolute', left: point.x - space.s4, width: space.s8, top: point.y,
                    height: Math.max(0, y(layer.base[point.place] ?? 0) - point.y),
                    backgroundColor: color, opacity: 0.22,
                  }}
                />
              )) : null}
              {corners.slice(1).map((point, at) => (
                <ChartStroke
                  key={at} x1={corners[at]?.x ?? 0} y1={corners[at]?.y ?? 0} x2={point.x} y2={point.y}
                  color={color} width={space.s2}
                />
              ))}
              {points.length === 1 || (layers.length === 1 && run[run.length - 1] === across.length - 1) ? (
                <ChartPoint
                  x={points[points.length - 1]?.x ?? 0} y={points[points.length - 1]?.y ?? 0} radius={space.s4}
                  color={color}
                />
              ) : null}
            </View>
          )
        })
      })}
    </>
  )
}
