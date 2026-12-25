import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { NessieText } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { size, space } from '../theme/tokens.generated'
import { chartPosition, chartTicks } from './chartLayout'
import { ChartPoint, chartColor } from './chartParts'
import type { NessieChartTone } from './chartParts'

/** One point: its place on the two axes and what it is. */
export type NessieScatterPoint = { label: string; across: number; upward: number }

/** Points on two numeric axes. A press reads a point out; each is an element for screen readers. */
export function NessieScatterChart(props: {
  label: string
  points: readonly NessieScatterPoint[]
  acrossTitle: string
  upwardTitle: string
  tone?: NessieChartTone
  acrossFormat?: (value: number) => string
  upwardFormat?: (value: number) => string
}) {
  const { points, acrossTitle, upwardTitle, acrossFormat = String, upwardFormat = String } = props
  const palette = useNessiePalette()
  const [width, setWidth] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  if (points.length === 0) return null
  const across = chartTicks(points.map((point) => point.across))
  const upward = chartTicks(points.map((point) => point.upward))
  const [left, right] = [across[0] ?? 0, across[across.length - 1] ?? 1]
  const [bottom, top] = [upward[0] ?? 0, upward[upward.length - 1] ?? 1]
  const height = space.s40 * 4
  const radius = space.s4
  const reading = (index: number) => {
    const point = points[index]
    if (!point) return ''
    return `${point.label}: ${acrossTitle} ${acrossFormat(point.across)}, ${upwardTitle} ${upwardFormat(point.upward)}`
  }
  const note = (text: string) => <NessieText variant="micro" color="inkSubtle">{text}</NessieText>
  return (
    <View accessibilityLabel={props.label} style={{ gap: space.s4 }}>
      {note(upwardTitle)}
      <View style={{ flexDirection: 'row', gap: space.s6, direction: 'ltr' }}>
        <View style={{ height, justifyContent: 'space-between' }}>
          {note(upwardFormat(top))}
          {note(upwardFormat(bottom))}
        </View>
        <View style={{ flex: 1, gap: space.s4 }}>
          <View
            onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
            style={{
              height, borderLeftWidth: size.borderWidth, borderBottomWidth: size.borderWidth,
              borderColor: palette.divider,
            }}
          >
            {width === 0 ? null : points.map((point, index) => {
              const x = radius + (1 - chartPosition(point.across, left, right)) * (width - radius * 2)
              const y = radius + chartPosition(point.upward, bottom, top) * (height - radius * 2)
              return (
                <Pressable
                  key={index}
                  accessibilityLabel={reading(index)}
                  hitSlop={space.s12}
                  onPress={() => setPicked(picked === index ? null : index)}
                  style={{ position: 'absolute', left: x - radius, top: y - radius }}
                >
                  <View style={{ width: radius * 2, height: radius * 2 }}>
                    <ChartPoint
                      x={radius} y={radius} radius={index === picked ? radius * 1.75 : radius}
                      color={chartColor(palette, props.tone ?? { series: 0 })}
                    />
                  </View>
                </Pressable>
              )
            })}
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {note(acrossFormat(left))}
            {note(acrossTitle)}
            {note(acrossFormat(right))}
          </View>
        </View>
      </View>
      {picked != null && picked < points.length
        ? <NessieText variant="caption">{reading(picked)}</NessieText> : null}
    </View>
  )
}
