import type { DrawnBox, DrawnLength, DrawnTrack } from '@nessie/mobile-ui'
import { alignOf } from './box-looks'
import type { Style } from './cascade'
import { readLength, splitWords, type Measure } from './css-values'

/** The cells a name in `grid-template-areas` stands for, from 1. */
export type Areas = Map<string, { row: number; column: number; rows: number; span: number }>

const share = (words: string): number | undefined => /^[\d.]+fr$/.test(words) ? parseFloat(words) : undefined

const trackOf = (words: string, measure: Measure): DrawnTrack => {
  const part = share(words)
  if (part !== undefined) return part > 0 ? { share: part } : { size: 0 }
  const range = /^minmax\((.*)\)$/s.exec(words)
  if (range) {
    const [low = '', high = ''] = splitWords(range[1]!, ',')
    const most = share(high)
    const least = readLength(low, measure)
    if (most !== undefined) return { share: most || 1, ...(least === undefined ? {} : { least }) }
    const size = readLength(high, measure) ?? least
    return size === undefined ? { auto: true } : { size }
  }
  const size = readLength(words, measure)
  return size === undefined ? { auto: true } : { size }
}

/** Reads the columns and rows, and what the page calls its cells. */
export const columnsOf = (box: DrawnBox, style: Style): Areas => {
  const measure = style.measure
  const words = splitWords((style.get('grid-template-columns') ?? 'none').replace(/\[[^\]]*\]/g, ' '), ' ')
  const tracks: DrawnTrack[] = []
  for (const word of words) {
    const repeat = /^repeat\((.*)\)$/s.exec(word)
    if (!repeat) {
      if (word !== 'none' && word !== 'subgrid') tracks.push(trackOf(word, measure))
      continue
    }
    const [count = '', ...rest] = splitWords(repeat[1]!, ',')
    const inside = splitWords(rest.join(','), ' ')
    if (count.startsWith('auto-f')) {
      const track = trackOf(inside[0] ?? '1fr', measure)
      const least = 'share' in track ? track.least : 'size' in track ? track.size : undefined
      box.columns = { least: least ?? 160, ...(count === 'auto-fill' ? { keep: true } : {}) }
    } else {
      for (let turn = 0; turn < Math.min(200, Number(count) || 1); turn += 1) {
        tracks.push(...inside.map(item => trackOf(item, measure)))
      }
    }
  }
  if (tracks.length > 0) {
    box.tracks = tracks
    delete box.columns
  }
  const rows = splitWords((style.get('grid-template-rows') ?? 'none').replace(/\[[^\]]*\]/g, ' '), ' ')
    .map(word => readLength(word, measure))
  if (rows.some(row => typeof row === 'number')) box.rowHeights = rows.map(row => typeof row === 'number' ? row : 0)
  const areas: Areas = new Map()
  const lines = [...(style.get('grid-template-areas') ?? '').matchAll(/"([^"]*)"|'([^']*)'/g)]
  lines.forEach((line, row) => {
    (line[1] ?? line[2] ?? '').trim().split(/\s+/).forEach((name, column) => {
      const known = areas.get(name)
      if (!known) areas.set(name, { row: row + 1, column: column + 1, rows: 1, span: 1 })
      else {
        known.rows = Math.max(known.rows, row + 2 - known.row)
        known.span = Math.max(known.span, column + 2 - known.column)
      }
    })
  })
  const most = Math.max(0, ...[...areas.values()].map(area => area.column + area.span - 1))
  if (most > 0 && !box.tracks && !box.columns) box.tracks = Array.from({ length: most }, () => ({ share: 1 }))
  return areas
}

/** From which line to which: `2`, `-1`, `span 3`, or a name. */
const lines = (start: string, end: string, count: number): { from?: number; span?: number } => {
  const line = (words: string): number | undefined => {
    if (!/^-?\d+$/.test(words)) return undefined
    const value = Number(words)
    return value < 0 ? count + 2 + value : value
  }
  const wide = (words: string): number | undefined => {
    const match = /^span\s+(\d+)$/.exec(words)
    return match ? Number(match[1]) : undefined
  }
  const from = line(start)
  const into = line(end)
  if (from !== undefined && into !== undefined) return { from: Math.min(from, into), span: Math.abs(into - from) || 1 }
  const span = wide(start) ?? wide(end)
  if (from !== undefined) return { from, ...(span ? { span } : {}) }
  if (into !== undefined) return { from: Math.max(1, into - (span ?? 1)), ...(span ? { span } : {}) }
  return span ? { span } : {}
}

const HALF: (DrawnLength | null)[] = [0, null, 0, null]

/** Where a child of a grid stands in it. */
export const standsInGrid = (child: DrawnBox, style: Style, grid: DrawnBox, areas: Areas, places: string): void => {
  const area = areas.get(style.get('grid-area') ?? '')
  if (area) Object.assign(child, area)
  else {
    const word = (name: string) => style.word(`grid-${name}`, 'auto')
    const across = lines(word('column-start'), word('column-end'), grid.tracks?.length ?? 1)
    const down = lines(word('row-start'), word('row-end'), grid.rowHeights?.length ?? 1)
    if (across.from) child.column = across.from
    if (across.span) child.span = across.span
    if (down.from) child.row = down.from
    if (down.span) child.rows = down.span
  }
  child.stand = alignOf(style.word('align-self'))
  const own = style.word('justify-self', 'auto')
  const place = alignOf(own === 'auto' ? places : own)
  if (!place || place === 'stretch') return
  if (child.width === undefined) child.fit = true
  if (child.margin?.some(side => side === null)) return
  const [top = 0, right = 0, bottom = 0, left = 0] = child.margin ?? []
  if (place === 'center') child.margin = child.margin ? [top, null, bottom, null] : HALF
  if (place === 'end') child.margin = [top, right, bottom, null]
  if (place === 'start') child.margin = [top, null, bottom, left]
}
