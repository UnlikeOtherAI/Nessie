import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PanResponder, Pressable, ScrollView, View, type TextStyle, type ViewStyle } from 'react-native'
import { NessieText } from '../theme/primitives'
import { useNessiePalette, useNessieStrings } from '../theme/theme'
import { opacity, radius, size, space, type Palette } from '../theme/tokens.generated'
import {
  cellName, columnName, indexAt, inRange, offsetOf, rangeOf, shownBetween, sizeOf,
  type NessieSheetAxis, type NessieSheetCell, type NessieSheetRange,
} from './sheetGeometry'
import {
  SheetBox, SheetChoice, SheetEditorFrame, SheetFooting, SheetHeading, ticksWidth, widthOf,
  type NessieSheetEditor, type NessieSheetRecords,
} from './SheetRecords'

export type NessieSheetEdge = { style?: 'thin' | 'medium' | 'thick' | 'double' | 'dotted'; color?: string }
/** How a cell looks. What is left out follows the theme. */
export type NessieSheetLook = {
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; textScale?: number
  ink?: string; fill?: string; wraps?: boolean
  /** Left out, words start at the start, numbers end at the end and answers of yes or no are in the middle. */
  side?: 'leading' | 'center' | 'trailing'
  level?: 'top' | 'middle' | 'bottom'
  top?: NessieSheetEdge; right?: NessieSheetEdge; bottom?: NessieSheetEdge; left?: NessieSheetEdge
}
/**
 * What one cell shows. `formula` is for whoever hears the cell instead of seeing it. A `choice` is one of a fixed
 * set of words, drawn as a small label. A `check` is a box, ticked when `isOn`, whose text is only spoken.
 */
export type NessieSheetValue = {
  text: string; kind?: 'text' | 'number' | 'boolean' | 'error' | 'choice' | 'check' | 'link'; formula?: string
  look?: NessieSheetLook; isMarked?: boolean; isPending?: boolean; isOn?: boolean
}
export type NessieSheetPerson = { id: string; name: string; color: string; range: NessieSheetRange; draft?: string }
/** The words of the grid and of its formula line. The host gives them in the reader's language. */
export type NessieSheetLabels = {
  empty: string; row: string; column: string; all: string; formula: string; content: string
  confirm: string; cancel: string; extendUp: string; extendDown: string; extendLeft: string; extendRight: string
}
type Props = {
  rows: NessieSheetAxis; columns: NessieSheetAxis; labels: NessieSheetLabels
  selection: NessieSheetRange | null; people?: readonly NessieSheetPerson[]
  value: (cell: NessieSheetCell) => NessieSheetValue | undefined
  onSelect: (range: NessieSheetRange) => void
  /** Left out, like `onResize`, for someone who may only read. */
  onEdit?: (cell: NessieSheetCell) => void
  onResize?: (columns: { start: number; end: number }, width: number) => void
  onShow?: (range: NessieSheetRange) => void
  /** Makes the sheet a table: named columns, rows with a box to tick and a line of totals. */
  records?: NessieSheetRecords
  /** A field over one cell while its value is changed. */
  editor?: NessieSheetEditor
}

const widths = { thin: size.borderWidth, medium: space.s2, thick: size.focusRing, double: size.focusRing, dotted: 1 }
const across = { leading: 'left', center: 'center', trailing: 'right' } as const
const down = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const
const usual = {
  text: 'leading', number: 'trailing', boolean: 'center', error: 'center',
  choice: 'leading', check: 'center', link: 'leading' } as const

function Edges({ look, palette }: { look: NessieSheetLook; palette: Palette }) {
  const line = (edge: NessieSheetEdge | undefined, place: ViewStyle, name: 'Top' | 'Left') => {
    if (!edge) return null
    const style = edge.style ?? 'thin'
    const width = name === 'Top' ? { borderTopWidth: widths[style] } : { borderLeftWidth: widths[style] }
    return <View pointerEvents="none" style={[place, width, { position: 'absolute',
      borderColor: edge.color ?? palette.ink, borderStyle: style === 'dotted' ? 'dotted' : 'solid' }]} />
  }
  return <>
    {line(look.top, { top: 0, left: 0, right: 0 }, 'Top')}
    {line(look.bottom, { bottom: 0, left: 0, right: 0 }, 'Top')}
    {line(look.left, { left: 0, top: 0, bottom: 0 }, 'Left')}
    {line(look.right, { right: 0, top: 0, bottom: 0 }, 'Left')}
  </>
}

const inks = { error: 'dangerText', link: 'link' } as const

function Cell({ cell, name, value, frame, selected, isTicked, labels, people, onPress }: {
  cell: NessieSheetCell; name?: string; value?: NessieSheetValue; frame: ViewStyle; selected: boolean
  isTicked: boolean; labels: NessieSheetLabels
  people: readonly NessieSheetPerson[]; onPress: () => void
}) {
  const palette = useNessiePalette()
  const look = value?.look ?? {}
  const place = look.side ?? usual[value?.kind ?? 'text']
  const lines = [look.underline && 'underline', look.strike && 'line-through'].filter(Boolean).join(' ')
  const text: TextStyle = {
    fontSize: size.sheetText * (look.textScale ?? 1), lineHeight: undefined, textAlign: across[place],
    fontWeight: look.bold ? '600' : '400', fontStyle: look.italic ? 'italic' : 'normal',
    fontVariant: ['tabular-nums'], opacity: value?.isPending ? opacity.pressed : 1,
    textDecorationLine: (lines || 'none') as TextStyle['textDecorationLine'],
  }
  const formula = value?.formula ? `${labels.formula} ${value.formula}` : ''
  const spoken = [name ? `${name}, ${cell.row}` : cellName(cell), value?.text || labels.empty, formula,
    ...people.map((person) => person.name)]
  return (
    <Pressable onPress={onPress} accessibilityLabel={spoken.filter(Boolean).join(', ')}
      accessibilityState={{ selected }} style={[frame, {
        position: 'absolute', overflow: 'hidden', paddingHorizontal: space.s4, paddingVertical: space.s4,
        justifyContent: down[look.level ?? 'bottom'], backgroundColor: look.fill ?? palette.surface,
        borderRightWidth: 0.5, borderBottomWidth: 0.5, borderColor: palette.divider,
      }]}>
      {isTicked ? <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
        backgroundColor: palette.accentSoft }} /> : null}
      {value?.isMarked ? <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
        backgroundColor: palette.warningSoft }} /> : null}
      {value?.kind === 'check' ? <View style={{ alignItems: 'center' }}>
        <SheetBox ticks={value.isOn ? 'all' : 'none'} />
      </View> : value?.kind === 'choice' ? value.text ? <SheetChoice text={value.text} /> : null
      : value?.text ? <NessieText variant="footnote"
        color={value.kind === 'error' || value.kind === 'link' ? inks[value.kind] : 'ink'}
        numberOfLines={look.wraps ? undefined : 1} style={[text, look.ink ? { color: look.ink } : null]}>
        {value.text}
      </NessieText> : null}
      <Edges look={look} palette={palette} />
    </Pressable>
  )
}

/** A touch area that reports how far it was dragged. */
function Grip({ style, onMove, onEnd, children }: {
  style: ViewStyle; onMove: (x: number, y: number) => void; onEnd: () => void; children?: ReactNode
}) {
  const latest = useRef({ onMove, onEnd })
  latest.current = { onMove, onEnd }
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_, move) => latest.current.onMove(move.dx, move.dy),
    onPanResponderRelease: () => latest.current.onEnd(),
    onPanResponderTerminate: () => latest.current.onEnd(),
  })).current
  return <View {...pan.panHandlers} accessible={false} style={[{ position: 'absolute',
    width: size.touchTarget, height: size.touchTarget, alignItems: 'center', justifyContent: 'center' }, style]}>
    {children}
  </View>
}

/**
 * A spreadsheet's grid. It scrolls both ways, keeps frozen rows and columns in place and draws only what is on
 * the screen. One tap selects a cell and a second one asks to edit it. The host owns values and selection.
 */
export function NessieSheetGrid({ rows, columns, labels, selection, people = [], value, onSelect, onEdit,
  onResize, onShow, records, editor }: Props) {
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const [room, setRoom] = useState({ width: 0, height: 0 })
  const [scroll, setScroll] = useState({ x: 0, y: 0 })
  const [draft, setDraft] = useState<number | null>(null)
  const start = useRef<{ anchor: NessieSheetCell; from: NessieSheetCell; width: number } | null>(null)
  const head = records ? size.touchTarget : size.sheetColumnHeader
  const side = records?.onTick ? ticksWidth(rows.count) : size.sheetRowHeader
  const foot = records?.footings?.length ? size.sheetColumnHeader : 0
  const width = Math.max(0, room.width - side)
  const height = Math.max(0, room.height - head - foot)
  const frozen = {
    x: Math.min(offsetOf(columns, (columns.frozen ?? 0) + 1), width * 2 / 3),
    y: Math.min(offsetOf(rows, (rows.frozen ?? 0) + 1), height * 2 / 3),
  }
  const whole = { width: offsetOf(columns, columns.count + 1), height: offsetOf(rows, rows.count + 1) }
  const near = {
    rows: shownBetween(rows, scroll.y + frozen.y, scroll.y + height),
    columns: shownBetween(columns, scroll.x + frozen.x, scroll.x + width),
  }
  const still = { rows: shownBetween(rows, 0, frozen.y), columns: shownBetween(columns, 0, frozen.x) }
  const seen = [near.rows[0], near.columns[0], near.rows.at(-1), near.columns.at(-1)]
  const report = useRef(onShow)
  report.current = onShow
  const key = seen.join()
  useEffect(() => {
    const [top, left, bottom, right] = key.split(',').map(Number)
    if (top && left && bottom && right) report.current?.({ top, left, bottom, right })
  }, [key])

  const press = (cell: NessieSheetCell) => {
    // A box is ticked by the first touch, as a box is anywhere else.
    if (records && onEdit && value(cell)?.kind === 'check') {
      onSelect(rangeOf(cell))
      onEdit(cell)
      return
    }
    const only = selection && selection.top === selection.bottom && selection.left === selection.right
    if (only && inRange(selection, cell)) onEdit?.(cell)
    else onSelect(rangeOf(cell))
  }
  const box = (range: NessieSheetRange): Record<'left' | 'top' | 'width' | 'height', number> => {
    const left = offsetOf(columns, range.left)
    const top = offsetOf(rows, range.top)
    const right = offsetOf(columns, range.right + 1)
    return { left, top, width: right - left, height: offsetOf(rows, range.bottom + 1) - top }
  }

  const marks = (
    <>
      {people.map((person) => <View key={person.id} pointerEvents="none" style={[box(person.range), {
        position: 'absolute', borderWidth: space.s2, borderColor: person.color,
        borderStyle: person.draft === undefined ? 'solid' : 'dashed' }]}>
        <NessieText variant="micro" numberOfLines={1} style={{ position: 'absolute', bottom: '100%', left: -space.s2,
          paddingHorizontal: space.s4, backgroundColor: person.color, color: palette.onAccent }}>
          {person.draft ? `${person.name}: ${person.draft}` : person.name}
        </NessieText>
      </View>)}
      {selection ? <View pointerEvents="none" style={[box(selection), { position: 'absolute',
        borderWidth: space.s2, borderColor: palette.accent }]} /> : null}
    </>
  )
  const cells = (shownRows: number[], shownColumns: number[]) => shownRows.flatMap((row) =>
    shownColumns.map((column) => {
      const cell = { row, column }
      return <Cell key={cellName(cell)} cell={cell} name={records?.headings[column - 1]?.name}
        isTicked={records?.onTick ? records.isTicked?.(row) === true : false} value={value(cell)} labels={labels}
        frame={box(rangeOf(cell))} selected={selection ? inRange(selection, cell) : false} onPress={() => press(cell)}
        people={people.filter((person) => inRange(person.range, cell))} />
    }))
  /** A part that does not scroll by itself: it is drawn over the scrolling one and moved by hand. */
  const part = (name: string, frame: ViewStyle, move: { x: number; y: number }, content: ReactNode) =>
    <View key={name} pointerEvents="box-none" style={[frame, { position: 'absolute', overflow: 'hidden' }]}>
      <View pointerEvents="box-none" style={{ position: 'absolute', left: -move.x, top: -move.y,
        width: whole.width, height: whole.height }}>
        {content}
      </View>
    </View>
  const heading = (name: string, spoken: string, frame: ViewStyle, chosen: boolean, onPress: () => void,
    adjust?: (by: number) => void, own?: ReactNode) =>
    <Pressable key={name} onPress={onPress} accessibilityRole="button" accessibilityLabel={spoken}
      accessibilityState={{ selected: chosen }}
      accessibilityActions={adjust ? [{ name: 'increment', label: strings.increase },
        { name: 'decrement', label: strings.decrease }] : undefined}
      onAccessibilityAction={(event) => adjust?.(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
      style={[frame, { position: 'absolute', alignItems: 'center', justifyContent: 'center',
        backgroundColor: palette.surfaceSunken, borderRightWidth: 0.5, borderBottomWidth: 0.5,
        borderColor: palette.borderStrong }]}>
      {chosen ? <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
        backgroundColor: palette.accentSoft }} /> : null}
      {own ?? <NessieText variant={chosen ? 'captionStrong' : 'caption'} color={chosen ? 'ink' : 'inkMuted'}>
        {name}
      </NessieText>}
    </Pressable>
  const named = (column: number) => records?.headings[column - 1]
  const columnHead = (column: number) => heading(columnName(column),
    named(column)?.name ?? `${labels.column} ${columnName(column)}`,
    { left: offsetOf(columns, column), top: 0, width: sizeOf(columns, column), height: head },
    selection !== null && column >= selection.left && column <= selection.right,
    () => records ? records.onHeading(column)
      : onSelect({ top: 1, left: column, bottom: rows.count, right: column }),
    onResize && ((by) => onResize({ start: column, end: column },
      widthOf(records, sizeOf(columns, column) + by * space.s12))),
    named(column) && <SheetHeading heading={named(column) ?? { name: '' }} resizes={Boolean(onResize)} />)
  const onTick = records?.onTick
  const rowHead = (row: number) => heading(String(row), `${onTick ? records?.labels.tick : labels.row} ${row}`,
    { left: 0, top: offsetOf(rows, row), width: side, height: sizeOf(rows, row) },
    onTick ? records?.isTicked?.(row) === true
      : selection !== null && row >= selection.top && row <= selection.bottom,
    () => onTick ? onTick(row) : onSelect({ top: row, left: 1, bottom: row, right: columns.count }), undefined,
    onTick && <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s4 }}>
      <SheetBox ticks={records?.isTicked?.(row) ? 'all' : 'none'} />
      <NessieText variant="caption" color="inkMuted">{row}</NessieText>
    </View>)

  /** Both ends of the selection can be held. The other end stays where it is. */
  const handle = (which: 'first' | 'last') => {
    if (!selection || selection.bottom >= rows.count || selection.right >= columns.count) return null
    const first = { row: selection.top, column: selection.left }
    const last = { row: selection.bottom, column: selection.right }
    const frame = box(selection)
    const x = which === 'first' ? frame.left : frame.left + frame.width
    const y = which === 'first' ? frame.top : frame.top + frame.height
    return <Grip key={which} style={{ left: x - size.touchTarget / 2, top: y - size.touchTarget / 2 }}
      onMove={(dx, dy) => {
        start.current ??= { anchor: which === 'first' ? last : first, from: which === 'first' ? first : last, width: 0 }
        const { anchor, from } = start.current
        const middle = box(rangeOf(from))
        onSelect(rangeOf(anchor, {
          row: indexAt(rows, middle.top + middle.height / 2 + dy),
          column: indexAt(columns, middle.left + middle.width / 2 + dx),
        }))
      }} onEnd={() => { start.current = null }}>
      <View style={{ width: size.sheetHandle, height: size.sheetHandle, borderRadius: radius.full,
        borderWidth: space.s2, borderColor: palette.surface, backgroundColor: palette.accent }} />
    </Grip>
  }
  const chosenColumn = !records && selection && selection.top === 1 && selection.bottom >= rows.count ? selection : null
  const shift = { x: scroll.x, y: scroll.y }
  /** The grip at the end of one column of a table: narrow, so the name beside it still opens its menu. */
  const edgeGrip = (column: number) => <Grip key={`edge${column}`}
    style={{ left: offsetOf(columns, column + 1) - space.s12, top: 0, width: space.s16 }}
    onMove={(dx) => {
      start.current ??= { anchor: { row: 1, column }, from: { row: 1, column }, width: sizeOf(columns, column) }
      setDraft(widthOf(records, Math.round(start.current.width + dx)))
    }}
    onEnd={() => {
      if (draft !== null) onResize?.({ start: column, end: column }, draft)
      start.current = null
      setDraft(null)
    }}>
    {draft !== null && start.current?.anchor.column === column ? <View style={{ width: space.s2, height: head,
      transform: [{ translateX: draft - start.current.width }], backgroundColor: palette.accent }} /> : null}
  </Grip>
  const edges = (shown: number[]) => records && onResize ? shown.map(edgeGrip) : null
  /** Where the cell being changed is, inside the part of the sheet it belongs to. */
  const field = () => {
    if (!editor) return null
    const frame = box(rangeOf(editor.cell))
    const isStill = { x: editor.cell.column <= (columns.frozen ?? 0), y: editor.cell.row <= (rows.frozen ?? 0) }
    const own = {
      left: side + (isStill.x ? 0 : frozen.x), top: head + (isStill.y ? 0 : frozen.y),
      width: isStill.x ? frozen.x : width - frozen.x, height: isStill.y ? frozen.y : height - frozen.y,
    }
    return <SheetEditorFrame key={cellName(editor.cell)} editor={editor} room={own} frame={{ ...frame,
      left: frame.left - (isStill.x ? 0 : scroll.x + frozen.x),
      top: frame.top - (isStill.y ? 0 : scroll.y + frozen.y) }} />
  }
  return (
    <View style={{ flex: 1, overflow: 'hidden', direction: 'ltr', backgroundColor: palette.surface }}
      onLayout={(event) => setRoom(event.nativeEvent.layout)}>
      <ScrollView nestedScrollEnabled bounces={false} scrollEventThrottle={16}
        onScroll={(event) => { const { y } = event.nativeEvent.contentOffset; setScroll((now) => ({ ...now, y })) }}
        style={{ position: 'absolute', left: side, top: head, right: 0, bottom: foot }}>
        <ScrollView horizontal nestedScrollEnabled bounces={false} scrollEventThrottle={16}
          onScroll={(event) => { const { x } = event.nativeEvent.contentOffset; setScroll((now) => ({ ...now, x })) }}>
          <View style={{ width: whole.width + size.touchTarget, height: whole.height + size.touchTarget }}>
            {cells(near.rows, near.columns)}
            {marks}
            {handle('first')}
            {handle('last')}
          </View>
        </ScrollView>
      </ScrollView>
      {frozen.y > 0 ? part('top', { left: side + frozen.x, top: head, right: 0, height: frozen.y },
        { x: shift.x + frozen.x, y: 0 }, <>{cells(still.rows, near.columns)}{marks}</>) : null}
      {frozen.x > 0 ? part('left', { left: side, top: head + frozen.y, bottom: foot, width: frozen.x },
        { x: 0, y: shift.y + frozen.y }, <>{cells(near.rows, still.columns)}{marks}</>) : null}
      {frozen.x > 0 && frozen.y > 0 ? part('corner', { left: side, top: head, width: frozen.x, height: frozen.y },
        { x: 0, y: 0 }, <>{cells(still.rows, still.columns)}{marks}</>) : null}
      {part('columns', { left: side + frozen.x, top: 0, right: 0, height: head },
        { x: shift.x + frozen.x, y: 0 }, <>
          {near.columns.map(columnHead)}
          {edges(near.columns)}
          {onResize && chosenColumn ? <Grip
            style={{ left: offsetOf(columns, chosenColumn.right + 1) - size.touchTarget / 2, top: 0 }}
            onMove={(dx) => {
              start.current ??= { anchor: { row: 1, column: 1 }, from: { row: 1, column: 1 },
                width: sizeOf(columns, chosenColumn.right) }
              setDraft(Math.max(space.s16, Math.round(start.current.width + dx)))
            }}
            onEnd={() => {
              if (draft !== null) onResize({ start: chosenColumn.left, end: chosenColumn.right }, draft)
              start.current = null
              setDraft(null)
            }}>
            <View style={{ width: size.focusRing * 2, height: head - space.s16, borderRadius: size.focusRing,
              transform: [{ translateX: draft === null || !start.current ? 0 : draft - start.current.width }],
              backgroundColor: palette.accent }} />
          </Grip> : null}
        </>)}
      {part('stillColumns', { left: side, top: 0, width: frozen.x, height: head }, { x: 0, y: 0 },
        <>{still.columns.map(columnHead)}{edges(still.columns)}</>)}
      {records && foot > 0 ? <>
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: foot, borderTopWidth: 0.5,
          borderColor: palette.borderStrong, backgroundColor: palette.surfaceSunken }} />
        {part('totals', { left: side + frozen.x, bottom: 0, right: 0, height: foot }, { x: shift.x + frozen.x, y: 0 },
          near.columns.map((column) => <SheetFooting key={column} records={records} column={column}
            frame={{ left: offsetOf(columns, column), top: 0, width: sizeOf(columns, column), height: foot }} />))}
        {part('stillTotals', { left: side, bottom: 0, width: frozen.x, height: foot }, { x: 0, y: 0 },
          still.columns.map((column) => <SheetFooting key={column} records={records} column={column}
            frame={{ left: offsetOf(columns, column), top: 0, width: sizeOf(columns, column), height: foot }} />))}
      </> : null}
      {part('rows', { left: 0, top: head + frozen.y, bottom: foot, width: side }, { x: 0, y: shift.y + frozen.y },
        near.rows.map(rowHead))}
      {part('stillRows', { left: 0, top: head, width: side, height: frozen.y }, { x: 0, y: 0 },
        still.rows.map(rowHead))}
      <Pressable accessibilityRole="button" accessibilityLabel={onTick ? records?.labels.tickAll : labels.all}
        disabled={Boolean(records) && !onTick}
        onPress={() => onTick ? onTick(null)
          : onSelect({ top: 1, left: 1, bottom: rows.count, right: columns.count })}
        style={{ position: 'absolute', left: 0, top: 0, width: side, height: head, justifyContent: 'center',
          paddingLeft: space.s8,
          backgroundColor: palette.surfaceSunken, borderRightWidth: 0.5, borderBottomWidth: 0.5,
          borderColor: palette.borderStrong }}>
        {onTick ? <SheetBox ticks={records?.ticks ?? 'none'} /> : null}
      </Pressable>
      {field()}
    </View>
  )
}
