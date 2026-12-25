import type { ReactNode } from 'react'
import { Pressable, View, type ViewStyle } from 'react-native'
import { NessieNotice } from '../containers/NessieCard'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessieText, elevationStyle } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'
import type { NessieSheetCell } from './sheetGeometry'

/** The heading of a column: its name, what kind of values it holds, and the way the rows are sorted by it. */
export type NessieSheetHeading = { name: string; icon?: IconName; mark?: IconName }
/** What was worked out under one column, and the answer. Without words, a plus shows that it can be asked. */
export type NessieSheetFooting = { name?: string; text?: string }

/**
 * What makes a sheet a table of records: columns with names instead of letters, rows that can be ticked and a line
 * of totals that stays at the bottom. Without it the grid is a spreadsheet. Text ends with an ellipsis at the edge
 * of its own cell, and any column's edge can be dragged, not only a selected one's.
 */
export type NessieSheetRecords = {
  headings: readonly NessieSheetHeading[]
  /** The words a screen reader says. */
  labels: { tick: string; tickAll: string; footing: string }
  /** One for each column, or none at all for a table without that line. */
  footings?: readonly NessieSheetFooting[]
  /** How narrow and how wide a column can be dragged. */
  widths?: { least: number; most: number }
  /** The box over all the row boxes. */
  ticks?: 'none' | 'some' | 'all'
  isTicked?: (row: number) => boolean
  onHeading: (column: number) => void
  /** Gets a row, or null for the box over all of them. Left out, no boxes are drawn. */
  onTick?: (row: number | null) => void
  onFooting?: (column: number) => void
}

/** A field laid over one cell while its value is changed, and why a value was refused. */
export type NessieSheetEditor = { cell: NessieSheetCell; error?: string; content: ReactNode }

/** The width of the row numbers of a table of records: a box, then the number. */
export const ticksWidth = (rows: number) =>
  space.s8 * 2 + space.s4 + size.iconMd + Math.ceil(String(rows).length * size.sheetText * 0.62)

export const widthOf = (records: NessieSheetRecords | undefined, asked: number) => records
  ? Math.min(records.widths?.most ?? 2_000, Math.max(records.widths?.least ?? 60, asked))
  : Math.max(space.s16, asked)

const boxes = { none: 'checkboxOff', some: 'checkboxMixed', all: 'checkboxOn' } as const

/** A box, ticked, partly ticked or not. */
export function SheetBox({ ticks }: { ticks: 'none' | 'some' | 'all' }) {
  return <NessieIcon name={boxes[ticks]} color={ticks === 'none' ? 'inkSubtle' : 'accent'} />
}

/** One of a fixed set of words, as a small label. */
export function SheetChoice({ text }: { text: string }) {
  const palette = useNessiePalette()
  return <View style={{ alignSelf: 'flex-start', maxWidth: '100%', borderRadius: radius.full,
    paddingHorizontal: space.s8, paddingVertical: space.s2, backgroundColor: palette.surfacePressed }}>
    <NessieText variant="footnote" numberOfLines={1}>{text}</NessieText>
  </View>
}

/** What a heading holds: the kind of the column, its name, the way it is sorted and the sign of its menu. */
export function SheetHeading({ heading, resizes }: { heading: NessieSheetHeading; resizes: boolean }) {
  const palette = useNessiePalette()
  return <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', gap: space.s6,
    paddingHorizontal: space.s8 }}>
    {heading.icon ? <NessieIcon name={heading.icon} size="sm" color="inkSubtle" /> : null}
    <NessieText variant="captionStrong" numberOfLines={1} style={{ flex: 1 }}>{heading.name}</NessieText>
    {heading.mark ? <NessieIcon name={heading.mark} size="sm" color="accent" /> : null}
    <NessieIcon name="chevronDown" size="sm" color="inkSubtle" />
    {resizes ? <View style={{ position: 'absolute', right: space.s2, width: space.s2, height: size.iconSm,
      backgroundColor: palette.borderStrong }} /> : null}
  </View>
}

/** What stands under one column. */
export function SheetFooting({ records, column, frame }: {
  records: NessieSheetRecords; column: number; frame: ViewStyle
}) {
  const palette = useNessiePalette()
  const footing = records.footings?.[column - 1]
  const { onFooting } = records
  if (!footing) return null
  const spoken = [records.headings[column - 1]?.name, records.labels.footing, footing.name, footing.text]
  return <Pressable disabled={!onFooting} onPress={() => onFooting?.(column)}
    accessibilityLabel={spoken.filter(Boolean).join(', ')} accessibilityRole={onFooting ? 'button' : undefined}
    style={[frame, { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: space.s6,
      justifyContent: footing.name ? 'space-between' : 'flex-end', paddingHorizontal: space.s8,
      backgroundColor: palette.surfaceSunken, borderRightWidth: 0.5, borderColor: palette.divider }]}>
    {footing.name ? <>
      <NessieText variant="footnote" color="inkSubtle" numberOfLines={1} style={{ flexShrink: 1 }}>
        {footing.name}
      </NessieText>
      <NessieText variant="captionStrong" numberOfLines={1}>{footing.text}</NessieText>
    </> : onFooting ? <NessieIcon name="plus" size="sm" color="inkSubtle" /> : null}
  </Pressable>
}

/** The field over a cell. In the lower half it grows upwards, so what is under it stays on the screen. */
export function SheetEditorFrame({ editor, frame, room }: {
  editor: NessieSheetEditor; frame: { left: number; top: number; width: number; height: number }
  /** The part of the sheet the cell is in, on the screen. */
  room: { left: number; top: number; width: number; height: number }
}) {
  const palette = useNessiePalette()
  const width = Math.min(Math.max(frame.width, size.touchTarget * 5), Math.max(room.width, frame.width))
  const left = Math.min(frame.left, Math.max(0, room.width - width))
  const growsUp = frame.top + frame.height / 2 > room.height / 2
  const place = growsUp ? { bottom: room.height - frame.top - frame.height } : { top: frame.top }
  const refusal = editor.error ? <View style={{ borderRadius: radius.lg, backgroundColor: palette.surface }}>
    <NessieNotice message={editor.error} tone="danger" />
  </View> : null
  return <View pointerEvents="box-none" style={[room, { position: 'absolute', overflow: 'hidden' }]}>
    <View style={[place, { position: 'absolute', left, width, gap: space.s4 }]}>
      {growsUp ? refusal : null}
      <View style={[elevationStyle('floating'), { minHeight: frame.height, justifyContent: 'center' }]}>
        {editor.content}
      </View>
      {growsUp ? null : refusal}
    </View>
  </View>
}
