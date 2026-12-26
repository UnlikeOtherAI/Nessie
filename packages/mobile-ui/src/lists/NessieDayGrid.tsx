import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { NessieDot } from '../marks/NessiePill'
import { NessiePressable, NessieText } from '../theme/primitives'
import { toneSoft, toneText, useNessiePalette } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'
import { shownDayMarks } from './dayMarks'
import type { NessieDayMark } from './dayMarks'

export type { NessieDayMark } from './dayMarks'

/** A day of a `NessieDayGrid`: its number, what is on it, and the whole of it in words for a screen reader. */
export type NessieDay = {
  label: string
  accessibilityLabel: string
  marks?: readonly NessieDayMark[]
  isToday?: boolean
  /** A day beside the ones asked about: the last of the month before. */
  isMuted?: boolean
}

/**
 * Days in rows of a week, one of them chosen: a single week to step through, or a month to look over.
 * A narrow day says what is on it with dots, a wide one names it. `days` start on the first of
 * `weekdays`, and are whole weeks.
 */
export function NessieDayGrid(props: {
  weekdays: readonly string[]
  days: readonly NessieDay[]
  selection?: number
  onSelect: (index: number) => void
}) {
  const [width, setWidth] = useState(0)
  const columns = Math.max(props.weekdays.length, 1)
  const isNamed = width / columns >= size.dayNamed
  const weeks = Array.from({ length: Math.ceil(props.days.length / columns) }, (_, week) => week * columns)
  return (
    <View style={styles.grid} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <View style={styles.week} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {props.weekdays.map((name, index) => (
          <NessieText key={index} variant="caption" color="inkMuted" align="center" numberOfLines={1} style={styles.name}>
            {name}
          </NessieText>
        ))}
      </View>
      {weeks.map((first) => (
        <View key={first} style={styles.week}>
          {props.weekdays.map((_, offset) => {
            const day = props.days[first + offset]
            return day ? (
              <DayCell key={offset} day={day} isSelected={first + offset === props.selection} isNamed={isNamed}
                onPress={() => props.onSelect(first + offset)} />
            ) : <View key={offset} style={styles.name} />
          })}
        </View>
      ))}
    </View>
  )
}

function DayCell({ day, isSelected, isNamed, onPress }: {
  day: NessieDay
  isSelected: boolean
  isNamed: boolean
  onPress: () => void
}) {
  const palette = useNessiePalette()
  const color = isSelected ? 'onAccent' : day.isToday ? 'link' : day.isMuted ? 'inkSubtle' : 'ink'
  return (
    <NessiePressable style={styles.day} onPress={onPress} accessibilityRole="button"
      accessibilityLabel={day.accessibilityLabel} accessibilityState={{ selected: isSelected }}>
      <View style={[styles.number, isSelected ? { backgroundColor: palette.accent } : null]}>
        <NessieText variant={isSelected || day.isToday ? 'bodyStrong' : 'body'} color={color} numberOfLines={1}>
          {day.label}
        </NessieText>
      </View>
      <DayMarks marks={day.marks ?? []} isNamed={isNamed} />
    </NessiePressable>
  )
}

function DayMarks({ marks, isNamed }: { marks: readonly NessieDayMark[]; isNamed: boolean }) {
  const palette = useNessiePalette()
  const { shown, more } = shownDayMarks(marks)
  if (!isNamed) {
    return <View style={styles.dots}>{shown.map((mark, index) => <NessieDot key={index} tone={mark.tone} />)}</View>
  }
  return (
    <View style={styles.names}>
      {shown.map((mark, index) => {
        const tone = mark.tone ?? 'accent'
        return (
          <View key={index} style={[styles.mark, { backgroundColor: toneSoft(palette, tone) }]}>
            <NessieText variant="caption" numberOfLines={1} tint={toneText(palette, tone)}>
              {mark.label}
            </NessieText>
          </View>
        )
      })}
      {more > 0 ? <NessieText variant="caption" color="inkMuted" style={styles.more}>{`+${more}`}</NessieText> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  grid: { gap: space.s4 },
  week: { flexDirection: 'row' },
  name: { flex: 1 },
  day: {
    flex: 1, alignItems: 'center', gap: space.s2, minHeight: size.touchTarget, borderRadius: radius.md,
    paddingHorizontal: space.s2, paddingBottom: space.s4,
  },
  number: {
    minWidth: size.controlCompact, minHeight: size.controlCompact, borderRadius: radius.full, alignItems: 'center',
    justifyContent: 'center',
  },
  dots: { flexDirection: 'row', gap: space.s2, minHeight: size.dot },
  names: { alignSelf: 'stretch', gap: space.s2 },
  mark: { borderRadius: radius.xs, paddingHorizontal: space.s4 },
  more: { paddingHorizontal: space.s4 },
})
