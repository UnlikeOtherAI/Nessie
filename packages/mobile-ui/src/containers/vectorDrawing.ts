/** Reads the plain part of an SVG file into outlines of straight stretches and lines of text. Nothing is fetched. */

export type VectorPoint = { x: number; y: number }
export type VectorOutline = {
  kind: 'outline'
  lines: VectorPoint[][]
  fill?: string
  stroke?: string
  width: number
  opacity: number
}
export type VectorLabel = {
  kind: 'label'
  text: string
  at: VectorPoint
  size: number
  color: string
  bold: boolean
  anchor: 'start' | 'middle' | 'end'
  opacity: number
}
export type VectorDrawing = {
  width: number
  height: number
  title: string
  /** False when the file holds something plain views cannot draw. */
  complete: boolean
  items: (VectorOutline | VectorLabel)[]
}

type Matrix = [number, number, number, number, number, number]
type Attributes = Record<string, string>
type Look = { attributes: Attributes; matrix: Matrix; hidden: boolean }

const plain: Matrix = [1, 0, 0, 1, 0, 0]
const handedDown = ['fill', 'stroke', 'stroke-width', 'font-size', 'font-weight', 'text-anchor', 'opacity', 'color']
const silent = new Set(['defs', 'style', 'title', 'desc', 'metadata', 'lineargradient', 'radialgradient', 'clippath',
  'symbol', 'marker', 'mask', 'pattern', 'filter'])
const limit = 5000

const multiply = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5]]
const place = (m: Matrix, x: number, y: number): VectorPoint =>
  ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] })
const numbers = (text = ''): number[] => (text.match(/[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/gi) ?? []).map(Number)
const number = (text: string | undefined, fallback = 0): number => numbers(text)[0] ?? fallback

export function vectorMatrix(text = ''): Matrix {
  let whole = plain
  for (const [, name, inside] of text.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const [a = 0, b, c = 0, d = 0, e = 0, f = 0] = numbers(inside)
    const angle = a * Math.PI / 180
    const turn: Matrix = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0]
    if (name === 'translate') whole = multiply(whole, [1, 0, 0, 1, a, b ?? 0])
    if (name === 'scale') whole = multiply(whole, [a, 0, 0, b ?? a, 0, 0])
    if (name === 'matrix') whole = multiply(whole, [a, b ?? 0, c, d, e, f])
    if (name === 'skewX') whole = multiply(whole, [1, 0, Math.tan(angle), 1, 0, 0])
    if (name === 'skewY') whole = multiply(whole, [1, Math.tan(angle), 0, 1, 0, 0])
    if (name === 'rotate') {
      whole = multiply(multiply(multiply(whole, [1, 0, 0, 1, b ?? 0, c]), turn), [1, 0, 0, 1, -(b ?? 0), -c])
    }
  }
  return whole
}

const counts: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 }

/** A path as straight stretches, a dozen for a curve. An arc is drawn as the straight line across it. */
export function vectorPath(text: string): { lines: VectorPoint[][]; complete: boolean } {
  const lines: VectorPoint[][] = []
  let at = { x: 0, y: 0 }
  let handle: VectorPoint | undefined
  let complete = true
  const go = (point: VectorPoint) => {
    lines[lines.length - 1]?.push(point)
    at = point
  }
  const curve = (one: VectorPoint, two: VectorPoint, end: VectorPoint) => {
    const from = at
    for (let step = 1; step <= 12; step += 1) {
      const t = step / 12
      const u = 1 - t
      const mix = (key: 'x' | 'y') => u * u * u * from[key] + 3 * u * u * t * one[key] + 3 * u * t * t * two[key]
        + t * t * t * end[key]
      go({ x: mix('x'), y: mix('y') })
    }
  }
  for (const [, letter = '', inside] of text.matchAll(/([a-z])([^a-df-z]*)/gi)) {
    const lower = letter.toLowerCase()
    const size = counts[lower]
    const all = numbers(inside)
    if (size === undefined || (lines.length === 0 && lower !== 'm')) return { lines, complete: false }
    if (size === 0) {
      const first = lines[lines.length - 1]?.[0]
      if (first) {
        go(first)
        lines.push([first])
      }
      continue
    }
    for (let index = 0; index + size <= all.length; index += size) {
      const origin = letter === lower ? at : { x: 0, y: 0 }
      const part = all.slice(index, index + size)
      const point = (offset: number) => ({ x: origin.x + part[offset]!, y: origin.y + part[offset + 1]! })
      const carried = handle
      handle = undefined
      const mirror = { x: 2 * at.x - (carried ?? at).x, y: 2 * at.y - (carried ?? at).y }
      if (lower === 'm' && index === 0) {
        at = point(0)
        lines.push([at])
      } else if (lower === 'm' || lower === 'l') go(point(0))
      else if (lower === 'h') go({ x: origin.x + part[0]!, y: at.y })
      else if (lower === 'v') go({ x: at.x, y: origin.y + part[0]! })
      else if (lower === 'c' || lower === 's') {
        handle = point(size - 4)
        curve(lower === 'c' ? point(0) : mirror, handle, point(size - 2))
      } else if (lower === 'q' || lower === 't') {
        const middle: VectorPoint = lower === 'q' ? point(0) : mirror
        const end = point(size - 2)
        const pull = (from: VectorPoint) =>
          ({ x: from.x + (middle.x - from.x) * 2 / 3, y: from.y + (middle.y - from.y) * 2 / 3 })
        curve(pull(at), pull(end), end)
        handle = middle
      } else {
        complete = false
        go(point(5))
      }
    }
  }
  return { lines: lines.filter(line => line.length > 1), complete }
}

const ellipse = (x: number, y: number, across: number, down: number): VectorPoint[] =>
  Array.from({ length: 37 }, (_, step) => {
    const angle = step * Math.PI / 18
    return { x: x + across * Math.cos(angle), y: y + down * Math.sin(angle) }
  })

function outline(name: string, said: Attributes): { lines: VectorPoint[][]; complete: boolean } | undefined {
  const get = (key: string, fallback = 0) => number(said[key], fallback)
  const whole = (line: VectorPoint[]) => ({ lines: [line], complete: true })
  if (name === 'path') return vectorPath(said.d ?? '')
  if (name === 'circle') return whole(ellipse(get('cx'), get('cy'), get('r'), get('r')))
  if (name === 'ellipse') return whole(ellipse(get('cx'), get('cy'), get('rx'), get('ry')))
  if (name === 'line') return whole([{ x: get('x1'), y: get('y1') }, { x: get('x2'), y: get('y2') }])
  if (name === 'rect') {
    const [x, y, width, height] = [get('x'), get('y'), get('width'), get('height')]
    return whole([{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }, { x, y }])
  }
  if (name === 'polyline' || name === 'polygon') {
    const all = numbers(said.points)
    const line = Array.from({ length: all.length >> 1 }, (_, index) => ({ x: all[index * 2]!, y: all[index * 2 + 1]! }))
    return whole(name === 'polygon' && line[0] ? [...line, line[0]] : line)
  }
  return undefined
}

const words = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&amp;/g, '&')

/** Undefined for text that is no SVG drawing. */
export function readVectorDrawing(source: string): VectorDrawing | undefined {
  const drawing: VectorDrawing = { width: 0, height: 0, title: '', complete: true, items: [] }
  const open: (Look & { name: string })[] = []
  let text: VectorLabel | undefined
  const paint = (value: string | undefined, fallback: string, look: Look): string | undefined => {
    const color = value ?? fallback
    if (color.startsWith('url(')) drawing.complete = false
    if (color === 'none' || color.startsWith('url(')) return undefined
    return color.toLowerCase() === 'currentcolor' ? look.attributes.color ?? 'black' : color
  }
  for (const [, close, rawName = '', rest = '', empty, letters] of source.replace(/<!--[\s\S]*?-->/g, '')
    .matchAll(/<(\/?)([\w:-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g)) {
    const above = open[open.length - 1]
    if (letters !== undefined) {
      if (above?.name === 'title' && open.length === 2) drawing.title = words(letters).trim()
      if (text) text.text += words(letters).replace(/\s+/g, ' ')
      continue
    }
    const name = rawName.toLowerCase()
    if (close) {
      if (name === 'text' && text) {
        text.text = text.text.trim()
        if (text.text) drawing.items.push(text)
        text = undefined
      }
      open.pop()
      continue
    }
    if (!above && name !== 'svg') return undefined
    if (drawing.items.length >= limit) {
      drawing.complete = false
      break
    }
    const said: Attributes = {}
    for (const [, key = '', double, single] of rest.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      said[key] = words(double ?? single ?? '')
    }
    for (const line of (said.style ?? '').split(';')) {
      const [key, value] = line.split(':')
      if (key && value) said[key.trim()] = value.trim()
    }
    let matrix = multiply(above?.matrix ?? plain, vectorMatrix(said.transform))
    if (!above) {
      const box = numbers(said.viewBox)
      const page = box.length === 4 && box[2]! > 0 && box[3]! > 0 ? box : undefined
      drawing.width = said.width && !said.width.endsWith('%') ? number(said.width) : page?.[2] ?? 300
      drawing.height = said.height && !said.height.endsWith('%') ? number(said.height) : page?.[3] ?? 150
      if (!(drawing.width > 0 && drawing.height > 0)) return undefined
      if (page) {
        const scale = Math.min(drawing.width / page[2]!, drawing.height / page[3]!)
        matrix = [scale, 0, 0, scale, (drawing.width - page[2]! * scale) / 2 - page[0]! * scale,
          (drawing.height - page[3]! * scale) / 2 - page[1]! * scale]
      }
    }
    const attributes: Attributes = {}
    for (const key of handedDown) attributes[key] = said[key] ?? above?.attributes[key] ?? ''
    attributes.opacity = String(number(above?.attributes.opacity || '1') * number(said.opacity, 1))
    const look: Look & { name: string } = {
      name, attributes, matrix, hidden: above?.hidden === true || silent.has(name) || said.display === 'none',
    }
    if (!empty) open.push(look)
    if (name === 'style' || name === 'use' || name === 'image' || said['clip-path'] || said.filter || said.mask) {
      drawing.complete = false
    }
    if (look.hidden || ['svg', 'g', 'a', 'tspan', 'use', 'image'].includes(name)) continue
    const opacity = number(attributes.opacity, 1)
    const scale = Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]))
    if (name === 'text') {
      text = {
        kind: 'label', text: '', at: place(matrix, number(said.x), number(said.y)), opacity,
        size: number(attributes['font-size'], 16) * scale,
        color: paint(attributes.fill || undefined, 'black', look) ?? 'black',
        bold: attributes['font-weight'] === 'bold' || number(attributes['font-weight']) >= 600,
        anchor: attributes['text-anchor'] === 'middle' ? 'middle'
          : attributes['text-anchor'] === 'end' ? 'end' : 'start',
      }
      continue
    }
    const shape = outline(name, said)
    if (!shape?.complete) drawing.complete = false
    if (!shape) continue
    drawing.items.push({
      kind: 'outline', lines: shape.lines.map(line => line.map(point => place(matrix, point.x, point.y))),
      fill: name === 'line' ? undefined : paint(attributes.fill || undefined, 'black', look),
      stroke: paint(attributes.stroke || undefined, 'none', look),
      width: number(attributes['stroke-width'], 1) * scale, opacity,
    })
  }
  return drawing.width > 0 ? drawing : undefined
}

export type VectorStrip = { x: number; y: number; width: number; height: number }

/** The inside of an outline as rows of flat strips, each `row` high: all a plain view can fill. */
export function vectorStrips(lines: VectorPoint[][], row: number): VectorStrip[] {
  const points = lines.flat()
  if (points.length < 3 || !(row > 0)) return []
  const top = Math.min(...points.map(point => point.y))
  const bottom = Math.max(...points.map(point => point.y))
  const strips: VectorStrip[] = []
  for (let y = top; y < bottom; y += row) {
    const height = Math.min(row, bottom - y)
    const middle = y + height / 2
    const crossings: { x: number; way: number }[] = []
    for (const line of lines) {
      line.forEach((from, index) => {
        const into = line[(index + 1) % line.length]!
        if ((from.y <= middle) === (into.y <= middle)) return
        crossings.push({ x: from.x + (middle - from.y) / (into.y - from.y) * (into.x - from.x),
          way: into.y > from.y ? 1 : -1 })
      })
    }
    crossings.sort((a, b) => a.x - b.x)
    let depth = 0
    let start = 0
    for (const { x, way } of crossings) {
      if (depth === 0) start = x
      depth += way
      if (depth !== 0 || x <= start) continue
      const last = strips.find(strip =>
        strip.x === start && strip.width === x - start && strip.y + strip.height === y)
      if (last) last.height += height
      else strips.push({ x: start, y, width: x - start, height })
    }
  }
  return strips
}
