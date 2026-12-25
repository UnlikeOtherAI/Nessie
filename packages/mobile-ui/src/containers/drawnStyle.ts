import type { TextStyle, ViewStyle } from 'react-native'
import { drawnValue, type DrawnBox, type DrawnDocument, type DrawnLength, type DrawnRun } from './drawnPage'

/** What React Native's own layout understands of a length: a number, a part of the parent, or nothing. */
export const drawnStyleLength = (length: DrawnLength | null | undefined): number | `${number}%` | undefined => {
  if (length === null || length === undefined || typeof length === 'number') return length ?? undefined
  if ('part' in length) return `${length.part * 100}%`
  return drawnValue(length) ?? drawnStyleLength(('least' in length ? length.least : length.most)[0])
}

const JUSTIFY = {
  start: 'flex-start', center: 'center', end: 'flex-end', between: 'space-between', around: 'space-around',
  evenly: 'space-evenly',
} as const

const ALIGN = {
  start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch', baseline: 'baseline',
} as const

const side = (length: DrawnLength | null | undefined) => (length === null ? 'auto' : drawnStyleLength(length))

/** The box as a view. Grids become rows that wrap; `within` is the box it stands in. */
export const drawnViewStyle = (box: DrawnBox, within?: DrawnBox): ViewStyle => {
  const across = box.layout === 'row' || box.layout === 'grid' || box.layout === 'line'
  const direction = across ? 'row' as const : 'column' as const
  const [top, right, bottom, left] = box.margin ?? []
  const pads = (box.padding ?? []).map(drawnStyleLength)
  const edge = (index: number) => box.edges?.[index]
  const corners = (box.corners ?? []).map(corner => drawnValue(corner, drawnValue(box.height) ?? 24))
  const count = within?.layout === 'grid' ? within.tracks?.length ?? 1 : 0
  const style: ViewStyle = {
    flexDirection: box.reversed ? `${direction}-reverse` : direction,
    flexWrap: box.wrap || box.layout === 'grid' || box.layout === 'line' ? 'wrap' : 'nowrap',
    justifyContent: JUSTIFY[box.justify ?? 'start'],
    alignItems: ALIGN[box.align ?? (box.layout === 'line' ? 'baseline' : 'stretch')],
    rowGap: box.gaps?.[0], columnGap: box.layout === 'grid' ? undefined : box.gaps?.at(-1),
    width: count > 0 ? `${100 * (box.span ?? 1) / count}%` : drawnStyleLength(box.width),
    height: drawnStyleLength(box.height),
    minWidth: drawnStyleLength(box.minWidth), minHeight: drawnStyleLength(box.minHeight),
    maxWidth: drawnStyleLength(box.maxWidth), maxHeight: drawnStyleLength(box.maxHeight), aspectRatio: box.ratio,
    marginTop: side(top), marginRight: side(right), marginBottom: side(bottom), marginLeft: side(left),
    paddingTop: pads[0], paddingRight: pads[1], paddingBottom: pads[2], paddingLeft: pads[3],
    borderTopWidth: edge(0)?.width, borderRightWidth: edge(1)?.width, borderBottomWidth: edge(2)?.width,
    borderLeftWidth: edge(3)?.width, borderTopColor: edge(0)?.color, borderRightColor: edge(1)?.color,
    borderBottomColor: edge(2)?.color, borderLeftColor: edge(3)?.color,
    borderStyle: box.edges?.some(item => item?.dashed) ? 'dashed' : 'solid',
    borderTopLeftRadius: corners[0], borderTopRightRadius: corners[1], borderBottomRightRadius: corners[2],
    borderBottomLeftRadius: corners[3],
    backgroundColor: box.fill ?? box.blends?.at(-1)?.stops[0]?.color, opacity: box.opacity,
    overflow: box.clips ? 'hidden' : 'visible', zIndex: box.depth,
    flexGrow: box.grow, flexShrink: within?.layout === 'row' ? box.shrink ?? 1 : 0, flexBasis: drawnStyleLength(box.basis),
    alignSelf: box.stand ? ALIGN[box.stand] : box.fit ? 'flex-start' : undefined,
    transform: box.turn === undefined ? undefined : [{ rotate: `${box.turn}deg` }],
  }
  if (box.place) {
    style.position = 'absolute'
    const [above, after, below, before] = box.place.map(drawnStyleLength)
    Object.assign(style, { top: above, right: after, bottom: below, left: before })
  }
  return Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined))
}

export const drawnTextStyle = (run: DrawnRun, line?: number): TextStyle => ({
  color: run.color, fontSize: run.size, fontWeight: `${Math.round((run.weight ?? 400) / 100) * 100}` as TextStyle['fontWeight'],
  fontStyle: run.italic ? 'italic' : 'normal', letterSpacing: run.spacing ?? 0,
  textDecorationLine: run.underline ? (run.strike ? 'underline line-through' : 'underline')
    : run.strike ? 'line-through' : 'none',
  ...(run.fill ? { backgroundColor: run.fill } : {}), ...(line ? { lineHeight: line } : {}),
})

/** Null when the words are not a drawn page. */
export const readDrawnDocument = (source: string): DrawnDocument | null => {
  try {
    const page = JSON.parse(source) as Partial<DrawnDocument> | null
    return page && typeof page === 'object' && page.root && typeof page.root === 'object' ? page as DrawnDocument : null
  } catch {
    return null
  }
}
