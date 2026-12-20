import { StyleSheet, View } from 'react-native'
import { NessieText } from '../theme/primitives'
import { toneFill, useNessiePalette } from '../theme/theme'
import type { NessieTone } from '../theme/theme'
import { space } from '../theme/tokens.generated'

export type NessieTrendPoint = { label: string; values: readonly (number | null)[] }
export type NessieTrendSeries = { label: string; tone: NessieTone }

/** Supply the same values in a readable table or list alongside the chart. */
export function NessieTrendChart({ label, series, points }: {
  label: string
  series: readonly NessieTrendSeries[]
  points: readonly NessieTrendPoint[]
}) {
  const palette = useNessiePalette()
  const values = points.flatMap((point) => point.values.slice(0, series.length))
    .filter((value): value is number => value != null && Number.isFinite(value))
  if (!values.length) return null
  const high = values.reduce((maximum, value) => Math.max(maximum, value), 0)
  const low = values.reduce((minimum, value) => Math.min(minimum, value), 0)
  const extent = high - low || 1
  const height = space.s40 * 3
  const baseline = high / extent * height
  return (
    <View style={styles.chart}>
      <View accessible accessibilityLabel={label} style={[styles.plot, { height }]}>
        <View style={[styles.baseline, { top: baseline, backgroundColor: palette.divider }]} />
        {points.map((point, index) => (
          <View key={index} style={styles.group}>
            {series.map((item, seriesIndex) => {
              const value = point.values[seriesIndex]
              if (value == null || !Number.isFinite(value)) return null
              const y = (high - value) / extent * height
              return (
                <View key={seriesIndex} style={[styles.bar, {
                  top: Math.min(y, baseline),
                  height: Math.abs(y - baseline),
                  left: `${(seriesIndex + 0.5) / (series.length + 1) * 100}%`,
                  width: `${100 / (series.length + 1)}%`,
                  backgroundColor: toneFill(palette, item.tone),
                }]} />
              )
            })}
          </View>
        ))}
      </View>
      <View style={styles.ends}>
        <NessieText variant="caption" style={styles.group}>{points[0]?.label}</NessieText>
        {points.length > 1 && (
          <NessieText variant="caption" align="right" style={styles.group}>{points[points.length - 1]?.label}</NessieText>
        )}
      </View>
      {series.map((item, index) => (
        <NessieText key={index} variant="captionStrong" tint={toneFill(palette, item.tone)}>{item.label}</NessieText>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  chart: { gap: space.s4 },
  plot: { flexDirection: 'row' },
  baseline: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth },
  group: { flex: 1 },
  bar: { position: 'absolute' },
  ends: { flexDirection: 'row' },
})
