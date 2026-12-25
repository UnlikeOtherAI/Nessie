import { useState } from 'react'
import { View } from 'react-native'
import { useNessiePalette } from '../theme/theme'
import { space } from '../theme/tokens.generated'
import { ChartPoint, ChartStroke, chartColor } from './chartParts'
import type { NessieChartTone } from './chartParts'

/**
 * The run of one number without axes: a line and a dot on the last value.
 * `label` says what it shows, with the ends in words.
 */
export function NessieSparkline(props: { label: string; values: readonly number[]; tone?: NessieChartTone }) {
  const palette = useNessiePalette()
  const [width, setWidth] = useState(0)
  const finite = props.values.filter(Number.isFinite)
  if (finite.length < 2) return null
  const height = space.s40
  const edge = space.s4
  const low = Math.min(...finite)
  const extent = Math.max(...finite) - low
  const points = finite.map((value, index) => ({
    x: edge + (index / (finite.length - 1)) * (width - edge * 2),
    // A flat series is a level line through the middle, not one along the floor.
    y: height - edge - (extent > 0 ? (value - low) / extent : 0.5) * (height - edge * 2),
  }))
  const color = chartColor(palette, props.tone ?? { series: 0 })
  const last = points[points.length - 1]
  return (
    <View
      accessible
      accessibilityLabel={props.label}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{ height, direction: 'ltr' }}
    >
      {points.slice(1).map((point, at) => (
        <ChartStroke
          key={at} x1={points[at]?.x ?? 0} y1={points[at]?.y ?? 0} x2={point.x} y2={point.y} color={color}
          width={space.s2}
        />
      ))}
      {last ? <ChartPoint x={last.x} y={last.y} radius={edge} color={color} /> : null}
    </View>
  )
}
