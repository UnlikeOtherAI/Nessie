/** SVG path data as straight pieces, for a renderer that has only rectangles. */

export type Point = { x: number; y: number }
export type Outline = { points: Point[]; closed: boolean }
export type Span = { x: number; y: number; width: number }

const COUNTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }
const CURVE_STEPS = 12
const NUMBER = /[ ,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/y
/** An arc's flags may stand with nothing between them and what follows. */
const FLAG = /[ ,]*([01])/y
const COMMAND = /[ ,]*([A-Za-z])/y
const END = /[ ,]*$/y

const cubic = (a: Point, b: Point, c: Point, d: Point): Point[] =>
  Array.from({ length: CURVE_STEPS }, (_, index) => {
    const t = (index + 1) / CURVE_STEPS
    const u = 1 - t
    const at = (key: 'x' | 'y') =>
      u * u * u * a[key] + 3 * u * u * t * b[key] + 3 * u * t * t * c[key] + t * t * t * d[key]
    return { x: at('x'), y: at('y') }
  })

/** An elliptical arc from its end points (SVG 1.1, appendix F.6). */
function arc(from: Point, values: number[], end: Point): Point[] {
  let [rx = 0, ry = 0] = values.map(Math.abs)
  const [, , degrees = 0, large = 0, sweep = 0] = values
  if (rx === 0 || ry === 0) return [end]
  const phi = (degrees * Math.PI) / 180
  const cos = Math.cos(phi)
  const sin = Math.sin(phi)
  const dx = (from.x - end.x) / 2
  const dy = (from.y - end.y) / 2
  const x = cos * dx + sin * dy
  const y = -sin * dx + cos * dy
  const scale = Math.sqrt(Math.max(1, (x * x) / (rx * rx) + (y * y) / (ry * ry)))
  rx *= scale
  ry *= scale
  const below = rx * rx * y * y + ry * ry * x * x
  if (below === 0) return [end]
  const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, rx * rx * ry * ry - below) / below)
  const cx = (factor * rx * y) / ry
  const cy = (-factor * ry * x) / rx
  const centre = { x: cos * cx - sin * cy + (from.x + end.x) / 2, y: sin * cx + cos * cy + (from.y + end.y) / 2 }
  const start = Math.atan2((y - cy) / ry, (x - cx) / rx)
  let turn = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - start
  if (sweep && turn < 0) turn += 2 * Math.PI
  if (!sweep && turn > 0) turn -= 2 * Math.PI
  const count = Math.max(2, Math.ceil(Math.abs(turn) / (Math.PI / 12)))
  return Array.from({ length: count }, (_, index) => {
    if (index === count - 1) return end
    const angle = start + (turn * (index + 1)) / count
    const px = rx * Math.cos(angle)
    const py = ry * Math.sin(angle)
    return { x: centre.x + px * cos - py * sin, y: centre.y + px * sin + py * cos }
  })
}

/** The outlines of a path, or null when it is not one. */
export function flattenPath(data: string): Outline[] | null {
  const outlines: Outline[] = []
  let outline: Outline | null = null
  let current: Point = { x: 0, y: 0 }
  let first: Point = current
  let control: { kind: 'C' | 'Q'; at: Point } | null = null
  let command = ''
  let index = 0
  const take = (pattern: RegExp): string | null => {
    pattern.lastIndex = index
    const found = pattern.exec(data)
    if (!found) return null
    index = pattern.lastIndex
    return found[1] ?? ''
  }
  const open = (): Outline => {
    if (!outline) {
      outline = { points: [current], closed: false }
      outlines.push(outline)
    }
    return outline
  }
  while (take(END) === null) {
    const letter = take(COMMAND)
    if (letter !== null) command = letter
    else if (command === '' || command === 'Z' || command === 'z') return null
    const kind = command.toUpperCase()
    const count = COUNTS[kind]
    if (count === undefined) return null
    const values: number[] = []
    for (let at = 0; at < count; at += 1) {
      const read = take(kind === 'A' && (at === 3 || at === 4) ? FLAG : NUMBER)
      if (read === null) return null
      values.push(Number(read))
    }
    const base = command === kind ? { x: 0, y: 0 } : current
    const point = (at: number): Point => ({ x: base.x + (values[at] ?? 0), y: base.y + (values[at + 1] ?? 0) })
    let next: { kind: 'C' | 'Q'; at: Point } | null = null
    if (kind === 'M') {
      current = point(0)
      first = current
      outline = null
      open()
      command = command === 'M' ? 'L' : 'l'
    } else if (kind === 'Z') {
      if (outline) (outline as Outline).closed = true
      outline = null
      current = first
    } else {
      const into = open()
      const mirrored = (wanted: 'C' | 'Q'): Point =>
        control?.kind === wanted ? { x: 2 * current.x - control.at.x, y: 2 * current.y - control.at.y } : current
      let end: Point
      if (kind === 'L') {
        end = point(0)
        into.points.push(end)
      } else if (kind === 'H' || kind === 'V') {
        const value = values[0] ?? 0
        end = kind === 'H' ? { x: base.x + value, y: current.y } : { x: current.x, y: base.y + value }
        into.points.push(end)
      } else if (kind === 'C' || kind === 'S') {
        const one = kind === 'C' ? point(0) : mirrored('C')
        const two = point(count - 4)
        end = point(count - 2)
        into.points.push(...cubic(current, one, two, end))
        next = { kind: 'C', at: two }
      } else if (kind === 'Q' || kind === 'T') {
        const by = kind === 'Q' ? point(0) : mirrored('Q')
        end = point(count - 2)
        const third = (a: Point): Point => ({ x: a.x + ((by.x - a.x) * 2) / 3, y: a.y + ((by.y - a.y) * 2) / 3 })
        into.points.push(...cubic(current, third(current), third(end), end))
        next = { kind: 'Q', at: by }
      } else {
        end = point(5)
        into.points.push(...arc(current, values, end))
      }
      current = end
    }
    control = next
  }
  return outlines
}

/** The rows of rectangles that fill the outlines by the non-zero rule, `step` high each, within `height`. */
export function fillSpans(outlines: Outline[], height: number, step: number): Span[] {
  const spans: Span[] = []
  for (let y = 0; y < height; y += step) {
    const line = y + step / 2
    const crossings: { x: number; turn: number }[] = []
    for (const { points } of outlines) {
      points.forEach((a, index) => {
        const b = points[(index + 1) % points.length] ?? a
        if (a.y <= line === b.y <= line) return
        crossings.push({ x: a.x + ((line - a.y) / (b.y - a.y)) * (b.x - a.x), turn: b.y > a.y ? 1 : -1 })
      })
    }
    crossings.sort((a, b) => a.x - b.x)
    let winding = 0
    let from = 0
    for (const { x, turn } of crossings) {
      if (winding === 0) from = x
      winding += turn
      if (winding === 0 && x > from) spans.push({ x: from, y, width: x - from })
    }
  }
  return spans
}
