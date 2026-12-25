import { View } from 'react-native'
import { NessieText } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { space } from '../theme/tokens.generated'
import { chartSectors } from './chartLayout'
import { ChartLegend, ChartTicksRing, chartColor } from './chartParts'
import type { NessieChartTone } from './chartParts'

/** One part of a whole. `text` is its value as a person reads it. */
export type NessieChartSlice = { label: string; value: number; text: string; tone: NessieChartTone }

/** A ring of parts with the total at its centre and every part named with its value underneath. */
export function NessieDonutChart(props: {
  label: string
  slices: readonly NessieChartSlice[]
  total: string
  totalCaption: string
}) {
  const palette = useNessiePalette()
  const sectors = chartSectors(props.slices.map((slice) => slice.value))
  const diameter = space.s40 * 4
  const colorAt = (degrees: number) => {
    const index = sectors.findIndex(({ start, sweep }) => degrees >= start && degrees < start + sweep)
    return chartColor(palette, props.slices[index]?.tone ?? 'other')
  }
  return (
    <View style={{ gap: space.s8 }}>
      <View
        accessible
        accessibilityLabel={`${props.label}, ${props.totalCaption} ${props.total}`}
        style={{
          width: diameter, height: diameter, alignSelf: 'center', alignItems: 'center', justifyContent: 'center',
          direction: 'ltr',
        }}
      >
        {sectors.some((sector) => sector.sweep > 0)
          ? <ChartTicksRing diameter={diameter} thickness={diameter * 0.17} from={0} sweep={360} colorAt={colorAt} />
          : null}
        <NessieText variant="title">{props.total}</NessieText>
        <NessieText variant="caption" color="inkMuted">{props.totalCaption}</NessieText>
      </View>
      <ChartLegend keys={props.slices.map(({ label, tone, text }) => ({ label, tone, value: text }))} />
    </View>
  )
}
