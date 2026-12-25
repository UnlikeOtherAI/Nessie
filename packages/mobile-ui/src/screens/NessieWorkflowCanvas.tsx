import { useEffect, useRef, useState } from 'react'
import { View, StyleSheet, type GestureResponderEvent } from 'react-native'
import { NessieButton, NessieIconButton } from '../actions/NessieButton'
import { NessieIcon, NessieText } from '../theme/primitives'
import type { IconName } from '../theme/icons.generated'
import { toneFill, toneSoft, useNessiePalette, type NessieTone } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'
import { WorkflowDiagram, type WorkflowDiagramProps } from './WorkflowDiagram'
import { acceptsDrop, contains, fit, scaled, screen, world, defaultCamera,
  type WorkflowCamera, type WorkflowPoint } from './workflowViewport'

export type NessieWorkflowNode = {
  id: string; title: string; position: WorkflowPoint; detail?: string; icon?: IconName; tone?: NessieTone
  ports?: readonly string[]; input?: boolean; output?: boolean; selected?: boolean
}
export type NessieWorkflowLink = {
  id: string; source: string; target: string; label: string; port?: number; selected?: boolean
}
export type NessieWorkflowLabels = { zoomOut: string; zoomIn: string; reset: string; fit: string; connect: string }
type Props = {
  nodes: readonly NessieWorkflowNode[]; links: readonly NessieWorkflowLink[]; labels: NessieWorkflowLabels
  panOnly?: boolean; onSelect: (id: string | null) => void; onLink: (id: string) => void
  onMove?: (id: string, point: WorkflowPoint) => void; onCenter?: (point: WorkflowPoint) => void
  onConnect?: (id: string, port: number, target: string | null) => void
}

const { workflowWidth: width, workflowHeight: height, workflowHeader: header, workflowPort: row } = size
const bounds = (node: NessieWorkflowNode) => ({
  ...node.position, width, height: header + (node.ports?.length ?? 0) * row,
})
const portTop = (node: NessieWorkflowNode, port: number) =>
  node.ports?.length ? header + (port + 0.5) * row : header / 2
const anchor = (node: NessieWorkflowNode, port?: number) => ({
  x: node.position.x + (port === undefined ? 0 : width),
  y: node.position.y + (port === undefined ? header / 2 : portTop(node, port)),
})
const delta = (a: WorkflowPoint, b: WorkflowPoint) => ({ x: a.x - b.x, y: a.y - b.y })
const mid = (a: WorkflowPoint, b: WorkflowPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const distance = (a: WorkflowPoint, b: WorkflowPoint) => Math.hypot(a.x - b.x, a.y - b.y)

function hitPort(nodes: readonly NessieWorkflowNode[], point: WorkflowPoint) {
  for (const node of nodes) {
    if (node.output === false) continue
    for (let index = 0; index < (node.ports?.length || 1); index++) {
      const { x, y } = delta(point, anchor(node, index))
      if (Math.abs(x) < size.touchTarget / 2 && Math.abs(y) < (node.ports?.length ? row : size.touchTarget) / 2) {
        return { node, index }
      }
    }
  }
  return null
}

type Gesture = {
  start: WorkflowPoint; camera: WorkflowCamera; source: ReturnType<typeof hitPort>; node?: NessieWorkflowNode
  pinch?: { center: WorkflowPoint; span: number }; dragged?: boolean
}

function Line({ start, end, color, thickness }: {
  start: WorkflowPoint; end: WorkflowPoint; color: string; thickness: number
}) {
  const length = distance(start, end)
  const center = mid(start, end)
  return <View style={{ position: 'absolute', backgroundColor: color, width: length, height: thickness,
    top: center.y - thickness / 2, left: center.x - length / 2,
    transform: [{ rotate: Math.atan2(end.y - start.y, end.x - start.x) + 'rad' }] }} />
}

function Wire({ start, end, link, onLink }: {
  start: WorkflowPoint; end: WorkflowPoint; link: NessieWorkflowLink; onLink: Props['onLink']
}) {
  const palette = useNessiePalette()
  const middle = mid(start, end)
  const bend = Math.max(space.s24, Math.abs(end.x - start.x) / 2)
  const points = Array.from({ length: 17 }, (_, index) => {
    const t = index / 16
    const u = 1 - t
    const at = (a: number, b: number, offset: number) => u ** 3 * a + 3 * u * u * t * (a + offset)
      + 3 * u * t * t * (b - offset) + t ** 3 * b
    return { x: at(start.x, end.x, bend), y: at(start.y, end.y, 0) }
  })
  return <>
    {points.slice(1).map((point, index) => <Line key={index} start={points[index]!} end={point}
      color={link.selected ? palette.accent : palette.inkSubtle}
      thickness={link.selected ? size.focusRing : space.s2} />)}
    <View accessible accessibilityRole="button" accessibilityLabel={link.label}
      onAccessibilityTap={() => onLink(link.id)} style={{ position: 'absolute', backgroundColor: palette.surface,
        left: middle.x - size.iconSm / 2, top: middle.y - size.iconSm / 2, borderRadius: radius.full }}>
      <NessieIcon name="arrowRight" size="sm" color={link.selected ? 'accent' : 'inkMuted'} />
    </View>
  </>
}

function Card({ node, camera, labels, onSelect, onConnect }: Pick<Props, 'labels' | 'onSelect' | 'onConnect'> & {
  node: NessieWorkflowNode; camera: WorkflowCamera
}) {
  const palette = useNessiePalette()
  const position = screen(camera, node.position)
  const tone = node.tone ?? 'accent'
  return (
    <View style={{ position: 'absolute', left: position.x, top: position.y, width, height: bounds(node).height,
      transformOrigin: 'top left', transform: [{ scale: camera.zoom }], borderRadius: radius.md,
      backgroundColor: palette.surface }}>
      <View accessible accessibilityRole="button" accessibilityState={{ selected: node.selected === true }}
        onAccessibilityTap={() => onSelect(node.id)}>
        <View style={{ height: header, flexDirection: 'row', alignItems: 'center',
          gap: space.s8, paddingHorizontal: space.s12 }}>
          <View style={{ padding: space.s6, backgroundColor: toneSoft(palette, tone), borderRadius: radius.sm }}>
            <NessieIcon name={node.icon ?? 'play'} size="sm" tint={toneFill(palette, tone)} />
          </View>
          <View style={{ flex: 1 }}>
            <NessieText variant="labelStrong" numberOfLines={1}>{node.title}</NessieText>
            {node.detail ? <NessieText variant="caption" numberOfLines={1} color="inkMuted">{node.detail}</NessieText>
              : null}
          </View>
        </View>
        {node.ports?.map((label, index) => <NessieText key={index} variant="caption" numberOfLines={1}
          style={{ height: row, paddingHorizontal: space.s12 }}>{label}</NessieText>)}
      </View>
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius.md, borderWidth: node.selected
        ? space.s2 : size.borderWidth, borderColor: node.selected ? palette.accent : palette.borderStrong }]} />
      {node.input !== false && <View style={{ position: 'absolute', left: -size.dot / 2, top: (header - size.dot) / 2,
        width: size.dot, height: size.dot, borderRadius: radius.full, backgroundColor: palette.inkSubtle }} />}
      {onConnect && node.output !== false && (node.ports?.length ? node.ports : [node.title]).map((name, index) =>
        <View key={index} accessible accessibilityRole="button" accessibilityLabel={labels.connect + ' ' + name}
          onAccessibilityTap={() => onConnect(node.id, index, null)} style={{
            position: 'absolute', left: width - space.s6, top: portTop(node, index) - space.s6,
            width: space.s12, height: space.s12, borderRadius: radius.full, backgroundColor: palette.accent,
          }} />)}
    </View>
  )
}

const point = (touch: { locationX: number; locationY: number }) => ({ x: touch.locationX, y: touch.locationY })

/**
 * A workflow or a diagram on a canvas. With `nodes` it is an editor the host owns; with a `diagram` it is a
 * picture to read, and the canvas places the boxes itself.
 */
export function NessieWorkflowCanvas(props: Props | WorkflowDiagramProps) {
  return 'diagram' in props ? <WorkflowDiagram {...props} /> : <WorkflowEditor {...props} />
}

/** A single touch surface keeps drag, port and pinch coordinates relative to the same origin. */
function WorkflowEditor({ nodes, links, labels, onSelect, onMove, onLink, onCenter, panOnly,
  onConnect }: Props) {
  const palette = useNessiePalette()
  const [camera, set] = useState(defaultCamera)
  const [extent, resize] = useState(0)
  const [moving, move] = useState<NessieWorkflowNode>()
  const [wire, draw] = useState<{ start: WorkflowPoint; end: WorkflowPoint }>()
  const gesture = useRef<Gesture | null>(null)
  const center = { x: extent / 2, y: height / 2 }
  const update = (next: WorkflowCamera) => { set(next); onCenter?.(world(next, center)) }
  const fitAll = () => update(fit(nodes.map(bounds), extent, height, size.workflowPadding))
  const firstFit = useRef(fitAll)
  firstFit.current = fitAll
  const empty = !nodes.length
  useEffect(() => { if (extent) firstFit.current() }, [empty, extent])
  const visible = nodes.map(node => moving?.id === node.id ? moving : node)
  const byId = new Map(visible.map(node => [node.id, node]))
  const wires = links.flatMap(link => {
    const source = byId.get(link.source)
    const target = byId.get(link.target)
    if (!source || !target) return []
    return [{ link, start: screen(camera, anchor(source, link.port ?? 0)), end: screen(camera, anchor(target)) }]
  })
  const front = [...nodes].reverse()
  const begin = (event: GestureResponderEvent) => {
    const start = point(event.nativeEvent)
    const position = world(camera, start)
    gesture.current = { start, camera, source: onConnect && !panOnly ? hitPort(front, position) : null,
      node: front.find(node => contains(bounds(node), position)) }
  }
  const change = (event: GestureResponderEvent) => {
    const current = gesture.current
    if (!current) return
    const [one, two] = event.nativeEvent.touches
    if (one && two) {
      const pivot = mid(point(one), point(two))
      const span = distance(point(one), point(two))
      if (!current.pinch) {
        current.pinch = { center: pivot, span: Math.max(1, span) }
        current.camera = camera
        move(undefined)
        draw(undefined)
      }
      const next = scaled(current.camera, current.camera.zoom * span / current.pinch.span, current.pinch.center)
      const shift = delta(pivot, current.pinch.center)
      set({ ...next, offset: { x: next.offset.x + shift.x, y: next.offset.y + shift.y } })
      return
    }
    const end = point(event.nativeEvent)
    if (current.pinch || distance(current.start, end) < space.s4) return
    current.dragged = true
    const { camera: initial, node, source } = current
    const { x, y } = delta(end, current.start)
    if (source) draw({ start: screen(initial, anchor(source.node, source.index)), end })
    else if (onMove && !panOnly && node) move({ ...node, position: {
      x: node.position.x + x / initial.zoom, y: node.position.y + y / initial.zoom,
    } })
    else set({ ...initial, offset: { x: initial.offset.x + x, y: initial.offset.y + y } })
  }
  const clear = () => { gesture.current = null; move(undefined); draw(undefined) }
  const finish = (event: GestureResponderEvent) => {
    const current = gesture.current
    clear()
    if (!current) return
    const end = point(event.nativeEvent)
    const { source, node, dragged } = current
    if (current.pinch) onCenter?.(world(camera, center))
    else if (source) {
      const drop = world(camera, end)
      const target = front.find(step => step.input !== false
        && acceptsDrop(bounds(step), anchor(step), drop, size.touchTarget))
      if (!dragged || target) onConnect?.(source.node.id, source.index, dragged ? target!.id : null)
    } else if (dragged) {
      if (moving) onMove?.(moving.id, moving.position)
      else onCenter?.(world(camera, center))
    } else if (node) onSelect(node.id)
    else {
      const edge = wires.find(entry => distance(mid(entry.start, entry.end), end) < size.touchTarget / 2)
      if (edge) onLink(edge.link.id)
      else onSelect(null)
    }
  }
  const pitch = space.s24 * camera.zoom * Math.max(1, Math.ceil(0.5 / camera.zoom))
  return (
    <View style={{ borderRadius: radius.lg, overflow: 'hidden', backgroundColor: palette.surfaceRaised }}>
      <View onLayout={event => resize(event.nativeEvent.layout.width)} pointerEvents="box-only"
        style={{ height, overflow: 'hidden', backgroundColor: palette.surfaceSunken }}
        onStartShouldSetResponder={() => true} onResponderGrant={begin} onResponderMove={change}
        onResponderRelease={finish} onResponderTerminate={clear} onResponderTerminationRequest={() => false}>
        {Array.from({ length: Math.ceil(height / pitch) + 1 }, (_, index) =>
          <View key={index} style={{ position: 'absolute', top: camera.offset.y % pitch + index * pitch,
            left: camera.offset.x % pitch, flexDirection: 'row', gap: pitch - space.s2 }}>
            {Array.from({ length: Math.ceil(extent / pitch) + 1 }, (_, column) =>
              <View key={column} style={{ backgroundColor: palette.border, borderRadius: radius.full,
                height: space.s2, width: space.s2 }} />)}
          </View>)}
        {wires.map(edge => <Wire key={edge.link.id} {...edge} onLink={onLink} />)}
        {wire && <Line {...wire} color={palette.accent} thickness={space.s2} />}
        {visible.map(node => <Card key={node.id} node={node} camera={camera} labels={labels}
          onSelect={onSelect} onConnect={panOnly ? undefined : onConnect} />)}
      </View>
      <View style={{ flexDirection: 'row', gap: space.s4, paddingHorizontal: space.s4 }}>
        <NessieIconButton icon="minus" label={labels.zoomOut}
          onPress={() => update(scaled(camera, camera.zoom / 1.25, center))} />
        <View accessibilityLabel={labels.reset}>
          <NessieButton title={Math.round(camera.zoom * 100) + '%'} variant="plain"
            onPress={() => update(scaled(camera, 1, center))} />
        </View>
        <NessieIconButton icon="plus" label={labels.zoomIn}
          onPress={() => update(scaled(camera, camera.zoom * 1.25, center))} />
        <NessieIconButton icon="expand" label={labels.fit} onPress={fitAll} />
      </View>
    </View>
  )
}
