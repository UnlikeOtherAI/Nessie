import { View } from 'react-native'
import { NessieText } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { radius, space } from '../theme/tokens.generated'
import { chartBar, chartLayers } from './chartLayout'
import type { ChartLayer } from './chartLayout'
import { ChartLegend, chartColor } from './chartParts'
import type { NessieChartSeries } from './chartParts'

/**
 * Horizontal bars, a row for each category, with every value written out. Several series sit under one
 * another or end to end; values below zero run the other way.
 */
export function NessieBarRows(props: {
  categories: readonly string[]
  series: readonly NessieChartSeries[]
  stacked?: boolean
  format?: (value: number) => string
}) {
  const { categories, series, stacked = false, format = String } = props
  const layers = chartLayers(series.map((line) => line.values), categories.length, stacked)
  const ends = layers.flatMap((layer) => layer.top.filter((value): value is number => value != null))
  const low = Math.min(0, ...ends)
  const high = Math.max(0, ...ends)
  const text = (place: number, index: number) => {
    const value = series[index]?.values[place]
    return value == null || !Number.isFinite(value) ? '—' : format(value)
  }
  const widest = categories.flatMap((_, place) => series.map((_line, index) => text(place, index)))
    .reduce((longest, value) => value.length > longest.length ? value : longest, '')
  const track = { series, layers, low, high }
  return (
    <View style={{ gap: space.s8 }}>
      {series.length > 1 ? <ChartLegend keys={series.map(({ label, tone }) => ({ label, tone }))} /> : null}
      {categories.map((name, place) => (
        <View
          key={place}
          accessible
          accessibilityLabel={`${name}: ${series.map((line, index) => series.length === 1
            ? text(place, index) : `${line.label} ${text(place, index)}`).join(', ')}`}
          style={{ gap: space.s2 }}
        >
          <View style={{ flexDirection: 'row', gap: space.s12 }}>
            <NessieText variant="caption" color="inkMuted" style={{ flex: 1 }}>{name}</NessieText>
            {series.length === 1 ? <NessieText variant="captionStrong">{text(place, 0)}</NessieText> : null}
          </View>
          {stacked ? (
            <>
              <BarTrack {...track} shown={series.map((_, index) => index)} place={place} />
              {series.length > 1 ? (
                <NessieText variant="micro" color="inkSubtle">
                  {series.map((line, index) => `${line.label} ${text(place, index)}`).join(' · ')}
                </NessieText>
              ) : null}
            </>
          ) : series.map((_, index) => (
            <View key={index} style={{ flexDirection: 'row', alignItems: 'center', gap: space.s8 }}>
              <View style={{ flex: 1 }}>
                <BarTrack {...track} shown={[index]} place={place} />
              </View>
              {series.length > 1 ? (
                // As wide as the longest value of all, so that every track has one length.
                <View style={{ alignItems: 'flex-end' }}>
                  <NessieText variant="micro" style={{ height: 0, opacity: 0 }}>{widest}</NessieText>
                  <NessieText variant="micro">{text(place, index)}</NessieText>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}

function BarTrack(props: {
  series: readonly NessieChartSeries[]
  layers: ChartLayer[]
  shown: number[]
  place: number
  low: number
  high: number
}) {
  const palette = useNessiePalette()
  return (
    <View
      style={{
        height: space.s8, borderRadius: radius.full, overflow: 'hidden', backgroundColor: palette.surfaceSunken,
        direction: 'ltr',
      }}
    >
      {props.shown.map((index) => {
        const layer = props.layers[index]
        const top = layer?.top[props.place]
        if (!layer || top == null) return null
        const bar = chartBar(layer.base[props.place] ?? 0, top, props.low, props.high)
        return (
          <View
            key={index}
            style={{
              position: 'absolute', top: 0, bottom: 0, left: `${bar.start * 100}%`, width: `${bar.length * 100}%`,
              backgroundColor: chartColor(palette, props.series[index]?.tone ?? 'other'),
            }}
          />
        )
      })}
    </View>
  )
}
