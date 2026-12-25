/**
 * A page somebody else designed (a wireframe, an HTML file) as boxes that already know their colours and measures.
 * The SwiftUI and Compose halves read this shape as JSON (`NessieDrawnDocument`), so its names are their contract.
 * Every number is in the page's own units; the sides of a box go top, right, bottom, left.
 */

/** Fixed, or a part of the space around the box (0.5 is half of it) with something added, or the least or most. */
export type DrawnLength = number | { part: number; plus?: number } | { least: DrawnLength[] } | { most: DrawnLength[] }

export type DrawnEdge = { width: number; color: string; dashed?: boolean }

/** Words of one look. `rise` lifts them off the line; `action` makes them a link. */
export type DrawnRun = {
  text: string
  size: number
  color: string
  weight?: number
  family?: 'mono' | 'serif'
  italic?: boolean
  underline?: boolean
  strike?: boolean
  fill?: string
  spacing?: number
  rise?: number
  action?: string
}

export type DrawnTrack = { size: DrawnLength } | { share: number; least?: DrawnLength } | { auto: true }

export type DrawnAlign = 'start' | 'center' | 'end' | 'stretch' | 'baseline'

export type DrawnJustify = 'start' | 'center' | 'end' | 'between' | 'around' | 'evenly'

export type DrawnBox = {
  /** Names the box for a layer that opens beside it. */
  id?: string

  // What it holds: boxes in a layout, or one of words, a picture and a drawing.
  layout?: 'block' | 'row' | 'column' | 'grid' | 'line'
  children?: DrawnBox[]
  runs?: DrawnRun[]
  /** The height of a line of words. Without one the letters decide. */
  line?: number
  words?: 'start' | 'center' | 'end'
  /** Never wraps. `cut` ends words that do not fit with an ellipsis. */
  single?: boolean
  cut?: boolean
  /** A picture the host reads and hands over by this key. `cover` fills the box and loses the edges. */
  picture?: { key: string; fit?: 'cover' | 'contain' | 'fill'; width?: number; height?: number }
  drawing?: { svg: string; stretch?: boolean }

  // Measures. `fit` is as wide as its content; `inner` leaves padding and edges out of width and height.
  width?: DrawnLength
  height?: DrawnLength
  minWidth?: DrawnLength
  minHeight?: DrawnLength
  maxWidth?: DrawnLength
  maxHeight?: DrawnLength
  fit?: boolean
  inner?: boolean
  ratio?: number
  /** Null shares out what is left over, as `auto` does. */
  margin?: (DrawnLength | null)[]
  padding?: DrawnLength[]

  // Looks.
  edges?: (DrawnEdge | null)[]
  /** Top left, top right, bottom right, bottom left. */
  corners?: DrawnLength[]
  fill?: string
  blends?: { angle: number; stops: { color: string; offset: number }[] }[]
  shadows?: { x: number; y: number; blur: number; spread: number; color: string }[]
  outline?: DrawnEdge & { offset: number }
  opacity?: number
  clips?: boolean

  // How it lays its children out.
  /** Between rows, then between columns. */
  gaps?: number[]
  justify?: DrawnJustify
  align?: DrawnAlign
  wrap?: boolean
  reversed?: boolean
  tracks?: DrawnTrack[]
  /** As many equal columns as fit at this width. `keep` holds places for columns with nothing in them. */
  columns?: { least: DrawnLength; keep?: boolean }
  rowHeights?: number[]
  /** Columns share the room out by what they hold, as a table's do. */
  table?: boolean

  // How it stands among its neighbours.
  grow?: number
  shrink?: number
  basis?: DrawnLength
  /** Its own way to stand across the line, where it differs from the others'. */
  stand?: DrawnAlign
  /** From 1. */
  column?: number
  span?: number
  row?: number
  rows?: number
  /** The next box of a `line` starts a new line. */
  breaks?: boolean
  /** Out of the flow, against the nearest box that `holds`: top, right, bottom, left. */
  place?: (DrawnLength | null)[]
  holds?: boolean
  /** Higher is drawn later. */
  depth?: number
  shift?: DrawnLength[]
  /** Degrees around its middle. */
  turn?: number

  // What it means.
  action?: string
  role?: 'link' | 'button' | 'field' | 'heading' | 'image'
  level?: number
  label?: string
  /** Not read out. */
  silent?: boolean
}

/** A box over the page: against the window, or beside the box named `beside`. */
export type DrawnLayer = {
  box: DrawnBox
  beside?: string
  side?: 'top' | 'right' | 'bottom' | 'left' | 'center'
}

export type DrawnDocument = {
  /** The width the page was designed for. Without one it is laid out to the width it gets. */
  width?: number
  /** The height of the window the layers stand in. */
  window?: number
  fill?: string
  root: DrawnBox
  layers?: DrawnLayer[]
}

export const drawnValue = (length: DrawnLength | null | undefined, whole?: number): number | undefined => {
  if (length === null || length === undefined || typeof length === 'number') return length ?? undefined
  if ('part' in length) return whole === undefined ? undefined : whole * length.part + (length.plus ?? 0)
  const values = ('least' in length ? length.least : length.most).map(item => drawnValue(item, whole))
  const known = values.filter(value => value !== undefined)
  if (known.length === 0) return undefined
  return 'least' in length ? Math.min(...known) : Math.max(...known)
}

/** The words of a box and of everything in it, as they are read out. */
export const drawnWords = (box: DrawnBox): string => {
  if (box.silent) return ''
  if (box.label) return box.label
  if (box.runs) return box.runs.map(run => run.text).join('').trim()
  return (box.children ?? []).map(drawnWords).filter(Boolean).join(' ')
}
