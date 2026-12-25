import { View } from 'react-native'
import { NessieText } from '../theme/primitives'
import { toneFill, useNessiePalette } from '../theme/theme'
import type { NessieTone } from '../theme/theme'
import { seriesColors, size, space } from '../theme/tokens.generated'
import type { Palette } from '../theme/tokens.generated'

/** What colours a mark: its place among the series, a status, or the rest folded together. */
export type NessieChartTone = { series: number } | { status: NessieTone } | 'other'

/** One named series: a value, or a gap, for each category. */
export type NessieChartSeries = { label: string; tone: NessieChartTone; values: readonly (number | null)[] }

/** Past the twelfth series the colours come round again; names and values still tell them apart. */
export function chartColor(palette: Palette, tone: NessieChartTone): string {
  const colors = seriesColors[palette.scheme]
  if (tone === 'other') return colors.other
  if ('status' in tone) return toneFill(palette, tone.status)
  return colors.colors[Math.abs(tone.series) % colors.colors.length] ?? colors.other
}

/** What each colour stands for, in words. */
export function ChartLegend(props: { keys: { label: string; tone: NessieChartTone; value?: string }[] }) {
  const palette = useNessiePalette()
  return (
    <View style={{ gap: space.s4 }}>
      {props.keys.map((key, index) => (
        <View key={index} accessible style={{ flexDirection: 'row', alignItems: 'center', gap: space.s6 }}>
          <View
            style={{
              width: size.dot, height: size.dot, borderRadius: size.dot,
              backgroundColor: chartColor(palette, key.tone),
            }}
          />
          <NessieText variant="caption" color="inkMuted" style={{ flex: 1 }}>{key.label}</NessieText>
          {key.value ? <NessieText variant="captionStrong">{key.value}</NessieText> : null}
        </View>
      ))}
    </View>
  )
}

/** A straight stroke between two points: a thin view, turned. */
export function ChartStroke(props: { x1: number; y1: number; x2: number; y2: number; color: string; width: number }) {
  const length = Math.hypot(props.x2 - props.x1, props.y2 - props.y1)
  return (
    <View
      style={{
        position: 'absolute',
        left: (props.x1 + props.x2 - length) / 2,
        top: (props.y1 + props.y2 - props.width) / 2,
        width: length,
        height: props.width,
        backgroundColor: props.color,
        transform: [{ rotate: `${Math.atan2(props.y2 - props.y1, props.x2 - props.x1)}rad` }],
      }}
    />
  )
}

/** A round mark centred on a point. */
export function ChartPoint(props: { x: number; y: number; radius: number; color: string }) {
  return (
    <View
      style={{
        position: 'absolute', left: props.x - props.radius, top: props.y - props.radius,
        width: props.radius * 2, height: props.radius * 2, borderRadius: props.radius,
        backgroundColor: props.color,
      }}
    />
  )
}

/**
 * An arc drawn as short ticks, so a ring needs nothing but views. Degrees run clockwise from the top;
 * `colorAt` colours each tick by where it sits.
 */
export function ChartTicksRing(props: {
  diameter: number
  thickness: number
  from: number
  sweep: number
  colorAt: (degrees: number) => string
}) {
  const radius = (props.diameter - props.thickness) / 2
  const steps = Math.max(1, Math.round(props.sweep / 3))
  return (
    <>
      {Array.from({ length: steps }, (_, index) => {
        const degrees = props.from + ((index + 0.5) * props.sweep) / steps
        const angle = (degrees * Math.PI) / 180
        const width = (radius * props.sweep * Math.PI) / 180 / steps + 1
        return (
          <View
            key={index}
            style={{
              position: 'absolute',
              left: props.diameter / 2 + radius * Math.sin(angle) - width / 2,
              top: props.diameter / 2 - radius * Math.cos(angle) - props.thickness / 2,
              width,
              height: props.thickness,
              backgroundColor: props.colorAt(degrees),
              transform: [{ rotate: `${degrees}deg` }],
            }}
          />
        )
      })}
    </>
  )
}
