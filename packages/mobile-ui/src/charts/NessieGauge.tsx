import { View } from 'react-native'
import { NessieText } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { space } from '../theme/tokens.generated'
import { ChartTicksRing, chartColor } from './chartParts'
import type { NessieChartTone } from './chartParts'

/**
 * A half ring filled to the share of a target reached. `value` sits inside it and `caption` under it.
 * `ratio` runs from 0 to 1; null draws the empty ring, for no target.
 */
export function NessieGauge(props: {
  label: string
  ratio: number | null
  value: string
  caption: string
  tone?: NessieChartTone
}) {
  const palette = useNessiePalette()
  const diameter = space.s40 * 4
  const color = chartColor(palette, props.tone ?? { series: 0 })
  const filled = -90 + 180 * Math.max(0, Math.min(props.ratio ?? 0, 1))
  return (
    <View
      accessible
      accessibilityLabel={`${props.label}, ${props.value}, ${props.caption}`}
      style={{ alignSelf: 'center', alignItems: 'center' }}
    >
      <View style={{ width: diameter, height: diameter / 2 + space.s8, overflow: 'hidden', direction: 'ltr' }}>
        <ChartTicksRing
          diameter={diameter} thickness={space.s8} from={-90} sweep={180}
          colorAt={(degrees) => degrees < filled ? color : palette.divider}
        />
      </View>
      <View style={{ marginTop: -space.s40, alignItems: 'center' }}>
        <NessieText variant="title">{props.value}</NessieText>
        <NessieText variant="caption" color="inkMuted">{props.caption}</NessieText>
      </View>
    </View>
  )
}
