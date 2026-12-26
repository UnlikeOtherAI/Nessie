import { useState } from 'react'
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'
import { NessieLink } from '../actions/NessieButton'
import { NessieText } from '../theme/primitives'
import { toneFill, toneSoft, toneText, useNessiePalette } from '../theme/theme'
import type { NessieTone } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'
import { calendarTracks, visibleCalendarSpan } from './calendarTracks'
import type { NessieCalendarSpan } from './calendarTracks'

export type { NessieCalendarSpan } from './calendarTracks'
export type NessieCalendarTick = { position: number; label: string }
/**
 * `label` is what a screen reader says. A block with a `title` is a card that shows it, with its `detail`
 * beneath, once it is as wide as a finger; one without is a plain bar.
 */
export type NessieCalendarBlock = {
  span: NessieCalendarSpan
  label: string
  title?: string
  detail?: string
  tone?: NessieTone
  onPress?: () => void
}
export type NessieCalendarLane = {
  label: string
  detail?: string
  working?: readonly NessieCalendarSpan[]
  blocks?: readonly NessieCalendarBlock[]
  onLabelPress?: () => void
}

function strip({ start, end }: NessieCalendarSpan) {
  const left = Math.max(0, start)
  return { left: `${left * 100}%` as const, width: `${(Math.min(1, end) - left) * 100}%` as const }
}

export function NessieCalendarGrid(props: {
  ticks: readonly NessieCalendarTick[]
  lanes: readonly NessieCalendarLane[]
  now?: number
}) {
  const marks = props.ticks.filter(({ position }) => position >= 0 && position <= 1)
    .sort((a, b) => a.position - b.position)
    .filter((tick, index, all) => tick.position !== all[index - 1]?.position)
  const closed = marks[marks.length - 1]?.position === 1
  const boundaries = marks.map(({ position }, index) => {
    if (!closed) return position
    return index ? (position + (marks[index - 1]?.position ?? 0)) / 2 : 0
  })
  return (
    <View style={styles.grid}>
      <View style={styles.header}>
        {marks.map(({ position, label }, index) => {
          const start = boundaries[index] ?? 0
          const end = boundaries[index + 1] ?? 1
          return (
            <NessieText
              key={position}
              variant="caption"
              align={position === 1 ? 'right' : closed && index > 0 ? 'center' : 'left'}
              style={[styles.tick, { width: `${(end - start) * 100}%`,
                marginLeft: `${index === 0 ? start * 100 : 0}%` }]}
            >
              {label}
            </NessieText>
          )
        })}
      </View>
      {props.lanes.map((lane, index) => <CalendarLane key={index} lane={lane} marks={marks} now={props.now} />)}
    </View>
  )
}

function CalendarLane({ lane, marks, now }: {
  lane: NessieCalendarLane
  marks: readonly NessieCalendarTick[]
  now: number | undefined
}) {
  const palette = useNessiePalette()
  const { fontScale } = useWindowDimensions()
  const [width, setWidth] = useState(0)
  const tracks = calendarTracks(lane.blocks ?? [])
  // Two lines of a card, however large the text is.
  const cardHeight = size.touchTarget * Math.max(1, fontScale)
  return (
    <View style={styles.grid}>
      {lane.label && lane.onLabelPress
        ? <NessieLink title={lane.label} onPress={lane.onLabelPress} />
        : lane.label ? <NessieText variant="captionStrong">{lane.label}</NessieText> : null}
      {lane.detail ? <NessieText variant="caption">{lane.detail}</NessieText> : null}
      <View style={[styles.trackDirection, { backgroundColor: palette.surfacePressed }]}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        {lane.working?.filter(visibleCalendarSpan).map((span, index) => (
          <View key={index} style={[styles.band, strip(span), { backgroundColor: palette.surface }]} />
        ))}
        {marks.map(({ position }) => (
          <View key={position} style={[styles.band, {
            left: `${position * 100}%`, width: StyleSheet.hairlineWidth, backgroundColor: palette.divider,
          }]} />
        ))}
        {now !== undefined && now >= 0 && now <= 1 ? (
          <View style={[styles.band, { left: `${now * 100}%`, width: space.s2, backgroundColor: palette.accent }]} />
        ) : null}
        {(tracks.length ? tracks : [[]]).map((track, index) => (
          <View key={index}
            style={{ height: track.some(({ title }) => title !== undefined) ? cardHeight : size.touchTarget }}>
            {track.map((block, blockIndex) => {
              const bar = (
                <CalendarBar block={block} isNamed={(Math.min(1, block.span.end) - Math.max(0, block.span.start))
                  * width >= size.touchTarget} />
              )
              const style = [styles.block, strip(block.span)]
              return block.onPress ? (
                <Pressable key={blockIndex} style={style} accessibilityRole="button"
                  accessibilityLabel={block.label} onPress={block.onPress}>
                  {bar}
                </Pressable>
              ) : (
                <View key={blockIndex} accessible accessibilityLabel={block.label} style={style}>{bar}</View>
              )
            })}
          </View>
        ))}
      </View>
    </View>
  )
}

function CalendarBar({ block, isNamed }: { block: NessieCalendarBlock; isNamed: boolean }) {
  const palette = useNessiePalette()
  const tone = block.tone ?? 'info'
  if (block.title === undefined) {
    return <View style={{ height: space.s16, backgroundColor: toneFill(palette, tone) }} />
  }
  return (
    <View style={[styles.card, { backgroundColor: toneSoft(palette, tone) }]}>
      <View style={[styles.edge, { backgroundColor: toneFill(palette, tone) }]} />
      {isNamed ? (
        <View style={styles.words}>
          <NessieText variant="captionStrong" numberOfLines={1} tint={toneText(palette, tone)}>{block.title}</NessieText>
          {block.detail ? (
            <NessieText variant="caption" numberOfLines={1} tint={toneText(palette, tone)}>{block.detail}</NessieText>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  grid: { gap: space.s4 },
  header: { minHeight: space.s24, direction: 'ltr', flexDirection: 'row' },
  trackDirection: { direction: 'ltr' },
  tick: { paddingHorizontal: space.s2 },
  band: { position: 'absolute', top: 0, bottom: 0 },
  block: { position: 'absolute', top: 0, bottom: 0, justifyContent: 'center' },
  card: {
    flex: 1, flexDirection: 'row', marginVertical: space.s2, marginEnd: space.s2, borderRadius: radius.xs,
    overflow: 'hidden',
  },
  edge: { width: space.s4 },
  words: { flex: 1, justifyContent: 'center', paddingHorizontal: space.s4 },
})
