import type { NessieTone } from '../theme/theme'

export type NessieDiagramDirection = 'downward' | 'upward' | 'rightward' | 'leftward'
export type NessieDiagramShape = 'rectangle' | 'rounded' | 'stadium' | 'subroutine' | 'cylinder' | 'circle'
  | 'doubleCircle' | 'flag' | 'diamond' | 'hexagon' | 'leanRight' | 'leanLeft' | 'trapezoid' | 'trapezoidFlipped'
export type NessieDiagramNode = {
  id: string; title: string; caption?: string; shape?: NessieDiagramShape; tone?: NessieTone
  dashed?: boolean; opens?: boolean; group?: string
}
/** An arrow. Either end may be a node or a group. */
export type NessieDiagramLink = {
  source: string; target: string; label?: string; line?: 'solid' | 'dotted' | 'thick' | 'hidden'
  head?: 'none' | 'arrow' | 'circle' | 'cross'; tail?: 'none' | 'arrow' | 'circle' | 'cross'
}
export type NessieDiagramGroup = { id: string; title: string; parent?: string; direction?: NessieDiagramDirection }
export type NessieDiagram = {
  /** What the picture is, for a person who hears it. */
  name: string
  direction?: NessieDiagramDirection
  nodes: readonly NessieDiagramNode[]
  links: readonly NessieDiagramLink[]
  groups?: readonly NessieDiagramGroup[]
}

export type DiagramSize = { width: number; height: number }
export type DiagramPoint = { x: number; y: number }
export type DiagramRect = DiagramPoint & DiagramSize
export type DiagramRoute = { link: number; points: DiagramPoint[]; label?: DiagramRect }
export type DiagramLayout = {
  size: DiagramSize; boxes: Map<string, DiagramRect>; groups: string[]; routes: DiagramRoute[]
}
export type DiagramSizes = (kind: 'node' | 'label' | 'group', id: string | number) => DiagramSize

type Cell = { box: boolean; main: number; cross: number; center: number; before: number[]; after: number[] }
type Edge = { link: number; from: string; into: string; label: DiagramSize }

const layerGap = 48
const boxGap = 24
const bendGap = 12
const padding = 16
const none: DiagramSize = { width: 0, height: 0 }

/** Every group around a thing, itself first. A group that would hold itself ends the walk. */
function chain(id: string, parents: Map<string, string>): string[] {
  const found = [id]
  for (let above = parents.get(id); above && !found.includes(above); above = parents.get(above)) found.push(above)
  return found
}

/** A group is laid out by itself, then stands as one box in the level around it. */
export function layoutDiagram(diagram: NessieDiagram, sizes: DiagramSizes): DiagramLayout {
  const groups = diagram.groups ?? []
  const known = new Set(groups.map(group => group.id))
  const parents = new Map<string, string>()
  for (const group of groups) {
    const circular = group.parent && chain(group.parent, parents).includes(group.id)
    parents.set(group.id, group.parent && known.has(group.parent) && !circular ? group.parent : '')
  }
  for (const node of diagram.nodes) parents.set(node.id, node.group && known.has(node.group) ? node.group : '')
  const levels = new Map<string, Edge[]>()
  diagram.links.forEach((link, index) => {
    if (!parents.has(link.source) || !parents.has(link.target)) return
    const into = chain(link.target, parents)
    const from = chain(link.source, parents).find(id => into.some(other => parents.get(other) === parents.get(id)))
    if (from === undefined) return
    const scope = parents.get(from) ?? ''
    const end = into.find(id => parents.get(id) === scope)
    if (end === undefined || (from === end && link.source !== link.target)) return
    levels.set(scope, [...levels.get(scope) ?? [],
      { link: index, from, into: end, label: link.label ? sizes('label', index) : none }])
  })

  const level = (scope: string, direction: NessieDiagramDirection): DiagramLayout => {
    const inner = new Map<string, DiagramLayout>()
    const items = new Map<string, DiagramSize>()
    for (const node of diagram.nodes) if (parents.get(node.id) === scope) items.set(node.id, sizes('node', node.id))
    for (const group of groups) {
      if (parents.get(group.id) !== scope) continue
      const content = level(group.id, group.direction ?? direction)
      const title = group.title ? sizes('group', group.id) : none
      inner.set(group.id, content)
      items.set(group.id, { width: Math.max(content.size.width, title.width) + 2 * padding,
        height: content.size.height + title.height + 2 * padding })
    }
    const edges = levels.get(scope) ?? []
    const placed = placeLevel(items, edges.filter(edge => edge.from !== edge.into), direction)
    const result: DiagramLayout = { size: placed.size, boxes: new Map(), groups: [], routes: [] }
    for (const [id, rect] of placed.boxes) {
      result.boxes.set(id, rect)
      const content = inner.get(id)
      if (!content) continue
      const x = rect.x + (rect.width - content.size.width) / 2
      const y = rect.y + rect.height - padding - content.size.height
      result.groups.push(id, ...content.groups)
      for (const [key, box] of content.boxes) result.boxes.set(key, { ...box, x: box.x + x, y: box.y + y })
      for (const route of content.routes) {
        result.routes.push({ ...route, points: route.points.map(point => ({ x: point.x + x, y: point.y + y })),
          label: route.label && { ...route.label, x: route.label.x + x, y: route.label.y + y } })
      }
    }
    for (const edge of edges) {
      const link = diagram.links[edge.link]!
      const from = result.boxes.get(link.source)
      const into = result.boxes.get(link.target)
      if (from && into && edge.from !== edge.into) result.routes.push(placed.route(edge, from, into))
      else if (from) result.routes.push(loop(edge, from))
    }
    return result
  }
  return level('', diagram.direction ?? 'downward')
}

function loop(edge: Edge, rect: DiagramRect): DiagramRoute {
  const right = rect.x + rect.width
  const top = rect.y + rect.height / 4
  const bottom = rect.y + rect.height * 3 / 4
  return { link: edge.link, points: [{ x: right, y: top }, { x: right + bendGap, y: top },
    { x: right + bendGap, y: bottom }, { x: right, y: bottom }] }
}

function placeLevel(items: Map<string, DiagramSize>, edges: readonly Edge[], direction: NessieDiagramDirection) {
  const vertical = direction === 'downward' || direction === 'upward'
  const backwards = direction === 'upward' || direction === 'leftward'
  const ids = [...items.keys()]
  const { ranks, turned } = rank(ids, edges)
  const cells: Cell[] = ids.map(id => {
    const { width, height } = items.get(id)!
    return { box: true, main: vertical ? height : width, cross: vertical ? width : height, center: 0, before: [],
      after: [] }
  })
  const layers: number[][] = Array.from({ length: Math.max(-1, ...ranks) + 1 }, () => [])
  ranks.forEach((value, index) => layers[value]!.push(index))
  const chains = edges.map((edge, index) => {
    const [start, end] = turned.has(index) ? [edge.into, edge.from] : [edge.from, edge.into]
    const path = [ids.indexOf(start)]
    const first = ranks[path[0]!]!
    const last = ranks[ids.indexOf(end)]!
    for (let value = first + 1; value < last; value++) {
      const words = value === Math.floor((first + last) / 2) ? edge.label : none
      cells.push({ box: false, main: vertical ? words.height : words.width,
        cross: vertical ? words.width : words.height, center: 0, before: [], after: [] })
      layers[value]!.push(cells.length - 1)
      path.push(cells.length - 1)
    }
    path.push(ids.indexOf(end))
    path.slice(1).forEach((cell, step) => {
      cells[path[step]!]!.after.push(cell)
      cells[cell]!.before.push(path[step]!)
    })
    return path
  })
  arrange(layers, cells)
  const starts: number[] = []
  const depth = layers.map(layer => Math.max(0, ...layer.map(cell => cells[cell]!.main)))
  let reach = 0
  layers.forEach((layer, index) => {
    const boxes = [layers[index - 1] ?? [], layer].every(row => row.some(cell => cells[cell]!.box))
    if (index) reach += boxes ? layerGap : layerGap / 2
    starts.push(reach)
    reach += depth[index]!
  })
  const left = Math.min(0, ...cells.map(cell => cell.center - cell.cross / 2))
  const breadth = Math.max(0, ...cells.map(cell => cell.center + cell.cross / 2)) - left
  const layerOf = new Map(layers.flatMap((layer, index) => layer.map(cell => [cell, index] as const)))
  const at = (cell: number, share: number): DiagramPoint => {
    const layer = layerOf.get(cell)!
    const along = starts[layer]! + depth[layer]! * share
    const main = backwards ? reach - along : along
    const cross = cells[cell]!.center - left
    return vertical ? { x: cross, y: main } : { x: main, y: cross }
  }
  const around = (middle: DiagramPoint, size: DiagramSize): DiagramRect =>
    ({ x: middle.x - size.width / 2, y: middle.y - size.height / 2, ...size })
  const side = (rect: DiagramRect, leaving: boolean): DiagramPoint => {
    const far = leaving !== backwards ? 1 : 0
    return vertical ? { x: rect.x + rect.width / 2, y: rect.y + rect.height * far }
      : { x: rect.x + rect.width * far, y: rect.y + rect.height / 2 }
  }
  return {
    size: vertical ? { width: breadth, height: reach } : { width: reach, height: breadth },
    boxes: new Map(ids.map((id, index) => [id, around(at(index, 0.5), items.get(id)!)])),
    /** Straight stretches with square corners: a picture made of plain views has no curves. */
    route(edge: Edge, from: DiagramRect, into: DiagramRect): DiagramRoute {
      const index = edges.indexOf(edge)
      const back = turned.has(index)
      const bends = chains[index]!.slice(1, -1)
      const stops = [side(back ? into : from, true), ...bends.flatMap(cell => [at(cell, 0), at(cell, 1)]),
        side(back ? from : into, false)]
      if (back) stops.reverse()
      const points = stops.flatMap((stop, order) => {
        const next = stops[order + 1]
        if (!next) return [stop]
        const middle = { x: (stop.x + next.x) / 2, y: (stop.y + next.y) / 2 }
        return vertical ? [stop, { x: stop.x, y: middle.y }, { x: next.x, y: middle.y }]
          : [stop, { x: middle.x, y: stop.y }, { x: middle.x, y: next.y }]
      })
      const words = bends.find(cell => cells[cell]!.cross > 0)
      return { link: edge.link, points, label: words === undefined ? undefined : around(at(words, 0.5), edge.label) }
    },
  }
}

/** Layers along the arrows. An arrow that would close a circle is walked the other way. */
function rank(ids: readonly string[], edges: readonly Edge[]) {
  const turned = new Set<number>()
  const state = new Map<string, 'open' | 'done'>()
  const visit = (id: string) => {
    state.set(id, 'open')
    edges.forEach((edge, index) => {
      if (edge.from !== id) return
      if (state.get(edge.into) === 'open') turned.add(index)
      else if (!state.has(edge.into)) visit(edge.into)
    })
    state.set(id, 'done')
  }
  for (const id of ids) if (!state.has(id)) visit(id)
  const ranks = ids.map(() => 0)
  const pairs = new Set<string>()
  const ends = edges.map((edge, index) => {
    const [from, into] = turned.has(index) ? [edge.into, edge.from] : [edge.from, edge.into]
    const key = JSON.stringify([from, into])
    const length = edge.label.width > 0 || pairs.has(key) ? 2 : 1
    pairs.add(key)
    return { from: ids.indexOf(from), into: ids.indexOf(into), length }
  })
  for (let changed = true; changed;) {
    changed = false
    for (const end of ends) {
      const next = ranks[end.from]! + end.length
      if (ranks[end.into]! < next) { ranks[end.into] = next; changed = true }
    }
  }
  const joined = new Set(ends.flatMap(end => [end.from, end.into]))
  const alone = ids.map((_, index) => index).filter(index => !joined.has(index))
  const first = joined.size ? Math.max(...ranks) + 1 : 0
  alone.forEach((item, index) => { ranks[item] = first + Math.floor(index / 3) })
  return { ranks, turned }
}

/** Orders each layer by its neighbours, then lines it up with them without breaking the gaps. */
function arrange(layers: number[][], cells: Cell[]) {
  const mean = (values: readonly number[], fallback: number) =>
    values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : fallback
  for (let pass = 0; pass < 4; pass++) {
    const down = pass % 2 === 0
    const order = layers.map((_, index) => index)
    for (const index of down ? order : order.reverse()) {
      const near = layers[index + (down ? -1 : 1)]
      if (!near) continue
      const row = layers[index]!
      const keys = new Map(row.map((cell, place) => [cell, mean((down ? cells[cell]!.before : cells[cell]!.after)
        .map(other => near.indexOf(other)).filter(found => found >= 0), place)]))
      layers[index] = [...row].sort((a, b) => keys.get(a)! - keys.get(b)!)
    }
  }
  for (let pass = 0; pass < 9; pass++) {
    const down = pass % 2 === 0
    for (const layer of down ? layers : [...layers].reverse()) {
      settle(layer, layer.map(id => {
        const cell = cells[id]!
        return mean((down ? cell.before : cell.after).map(other => cells[other]!.center), cell.center)
      }), cells)
    }
  }
}

/** Neighbours that push each other share the average of what they want. */
function settle(layer: readonly number[], wanted: readonly number[], cells: readonly Cell[]) {
  let reach = 0
  const offsets = layer.map((id, place) => {
    const previous = place ? cells[layer[place - 1]!]! : null
    const cell = cells[id]!
    if (previous) reach += (previous.cross + cell.cross) / 2 + (previous.box && cell.box ? boxGap : bendGap)
    return reach
  })
  const blocks: { sum: number; count: number }[] = []
  wanted.forEach((value, place) => {
    let block = { sum: value - offsets[place]!, count: 1 }
    for (let last = blocks[blocks.length - 1]; last && last.sum / last.count > block.sum / block.count;
      last = blocks[blocks.length - 1]) {
      block = { sum: block.sum + last.sum, count: block.count + last.count }
      blocks.pop()
    }
    blocks.push(block)
  })
  const centers = blocks.flatMap(block => Array.from({ length: block.count }, () => block.sum / block.count))
  layer.forEach((id, place) => { cells[id]!.center = centers[place]! + offsets[place]! })
}
