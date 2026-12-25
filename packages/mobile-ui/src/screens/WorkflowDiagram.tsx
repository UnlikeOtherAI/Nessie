import { useMemo, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { NessieText } from '../theme/primitives'
import { toneFill, toneSoft, useNessiePalette, useNessieType } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'
import { layoutDiagram, type DiagramPoint, type DiagramSize, type NessieDiagram, type NessieDiagramNode,
} from './diagramLayout'

export type WorkflowDiagramProps = {
  diagram: NessieDiagram
  /** `fitted`: as wide as the column, and it does not take a finger. `explorable`: scrolls at life size. */
  style?: 'fitted' | 'explorable'
  onOpen?: (id: string) => void
  /** Answers a tap on a fitted picture. */
  onExpand?: () => void
}

const widest = size.workflowWidth - 2 * space.s16

/** Plain views cannot measure words before they stand, so their room is counted from the letters. */
function wordsSize(text: string, letter: { fontSize: number; lineHeight: number }): DiagramSize {
  if (!text) return { width: 0, height: 0 }
  const length = [...text].length * letter.fontSize * 0.6
  const lines = Math.min(6, Math.ceil(length / widest * 1.15))
  return { width: Math.min(widest, length), height: Math.max(1, lines) * letter.lineHeight }
}

function Stretch({ from, to, color, thick }: { from: DiagramPoint; to: DiagramPoint; color: string; thick: number }) {
  return <View style={{ position: 'absolute', backgroundColor: color, left: Math.min(from.x, to.x) - thick / 2,
    top: Math.min(from.y, to.y) - thick / 2, width: Math.abs(to.x - from.x) + thick,
    height: Math.abs(to.y - from.y) + thick }} />
}

/** An arrow's tip: a square turned towards the box, half hidden by it, or a dot. */
function Tip({ at, from, kind, color }: { at: DiagramPoint; from: DiagramPoint; kind: string; color: string }) {
  if (kind === 'none') return null
  const along = { x: Math.sign(at.x - from.x), y: Math.sign(at.y - from.y) }
  return <View style={{ position: 'absolute', left: at.x - along.x * space.s4 - space.s4,
    top: at.y - along.y * space.s4 - space.s4, width: space.s8, height: space.s8, backgroundColor: color,
    borderRadius: kind === 'arrow' ? 0 : radius.full, transform: [{ rotate: '45deg' }] }} />
}

function Box({ node, onOpen }: { node: NessieDiagramNode; onOpen?: (id: string) => void }) {
  const palette = useNessiePalette()
  const round = node.shape === 'stadium' || node.shape === 'circle' || node.shape === 'doubleCircle'
  const square = node.shape === 'rectangle' || node.shape === 'subroutine'
  const leads = node.opens === true && onOpen !== undefined
  const label = [node.title, node.caption].filter(Boolean).join(', ')
  return (
    <Pressable accessible accessibilityLabel={label} accessibilityRole={leads ? 'button' : undefined}
      disabled={!leads} onPress={() => onOpen?.(node.id)} style={{ flex: 1, alignItems: 'center',
        justifyContent: 'center', paddingHorizontal: space.s8, borderRadius: round ? radius.full : square ? 0 : radius.md,
        borderWidth: size.borderWidth, borderStyle: node.dashed ? 'dashed' : 'solid',
        borderColor: node.tone ? toneFill(palette, node.tone) : palette.borderStrong,
        backgroundColor: node.tone ? toneSoft(palette, node.tone) : palette.surface }}>
      <NessieText variant="labelStrong" align="center" numberOfLines={6} color={leads ? 'link' : 'ink'}>
        {node.title}
      </NessieText>
      {node.caption ? <NessieText variant="caption" align="center" numberOfLines={6} color="inkMuted">
        {node.caption}
      </NessieText> : null}
    </Pressable>
  )
}

/** A picture to read: the canvas places the boxes itself. */
export function WorkflowDiagram({ diagram, style = 'fitted', onOpen, onExpand }: WorkflowDiagramProps) {
  const palette = useNessiePalette()
  const type = useNessieType()
  const [room, measure] = useState<DiagramSize>({ width: 0, height: 0 })
  const layout = useMemo(() => {
    const nodes = new Map(diagram.nodes.map(node => [node.id, node]))
    const groups = new Map((diagram.groups ?? []).map(group => [group.id, group]))
    return layoutDiagram(diagram, (kind, id) => {
      if (kind === 'group') return wordsSize(groups.get(String(id))?.title ?? '', type.captionStrong)
      if (kind === 'label') {
        const words = wordsSize(diagram.links[Number(id)]?.label ?? '', type.caption)
        return { width: words.width + space.s8, height: words.height + space.s4 }
      }
      const node = nodes.get(String(id))
      const title = wordsSize(node?.title ?? '', type.labelStrong)
      const caption = wordsSize(node?.caption ?? '', type.caption)
      return { width: Math.max(size.touchTarget, title.width, caption.width) + 2 * space.s12,
        height: Math.max(size.touchTarget, title.height + caption.height + 2 * space.s8) }
    })
  }, [diagram, type])
  const inner = room.width - 2 * space.s12
  const zoom = style === 'explorable' ? 1 : Math.max(0.05, Math.min(1, inner / Math.max(1, layout.size.width),
    (size.workflowHeight - 2 * space.s12) / Math.max(1, layout.size.height)))
  const titles = new Map((diagram.groups ?? []).map(group => [group.id, group.title]))
  const color = palette.inkMuted
  const picture = (
    <View style={{ width: layout.size.width, height: layout.size.height, transformOrigin: 'top left',
      transform: [{ scale: zoom }] }}>
      {layout.groups.map(id => {
        const rect = layout.boxes.get(id)!
        return <View key={id} style={{ position: 'absolute', left: rect.x, top: rect.y, width: rect.width,
          height: rect.height, alignItems: 'center', padding: space.s8, borderRadius: radius.lg,
          borderWidth: size.borderWidth, borderColor: palette.border, backgroundColor: palette.surfaceRaised }}>
          <NessieText variant="captionStrong" color="inkMuted">{titles.get(id)}</NessieText>
        </View>
      })}
      {layout.routes.map(route => {
        const link = diagram.links[route.link]!
        const { points } = route
        if (link.line === 'hidden' || points.length < 2) return null
        const thick = link.line === 'thick' ? size.focusRing : space.s2
        return <View key={route.link} style={{ opacity: link.line === 'dotted' ? 0.6 : 1 }}>
          {points.slice(1).map((point, index) =>
            <Stretch key={index} from={points[index]!} to={point} color={color} thick={thick} />)}
          <Tip at={points[points.length - 1]!} from={points[points.length - 2]!} kind={link.head ?? 'arrow'}
            color={color} />
          <Tip at={points[0]!} from={points[1]!} kind={link.tail ?? 'none'} color={color} />
          {route.label && <View style={{ position: 'absolute', left: route.label.x, top: route.label.y,
            width: route.label.width, height: route.label.height, backgroundColor: palette.surfaceSunken }}>
            <NessieText variant="caption" align="center" color="inkMuted">{link.label}</NessieText>
          </View>}
        </View>
      })}
      {diagram.nodes.map(node => {
        const rect = layout.boxes.get(node.id)
        return rect && <View key={node.id} style={{ position: 'absolute', left: rect.x, top: rect.y,
          width: rect.width, height: rect.height }}><Box node={node} onOpen={onOpen} /></View>
      })}
    </View>
  )
  if (style === 'explorable') {
    return (
      <ScrollView accessibilityLabel={diagram.name} style={{ flex: 1, backgroundColor: palette.surfaceSunken }}>
        <ScrollView horizontal contentContainerStyle={{ padding: space.s16 }}>{picture}</ScrollView>
      </ScrollView>
    )
  }
  return (
    <Pressable accessible={false} accessibilityLabel={diagram.name} onPress={onExpand}
      onLayout={event => measure(event.nativeEvent.layout)} style={{ padding: space.s12, overflow: 'hidden',
        alignItems: 'flex-start', borderRadius: radius.lg, backgroundColor: palette.surfaceSunken,
        height: layout.size.height * zoom + 2 * space.s12 }}>
      <View style={{ marginLeft: Math.max(0, (inner - layout.size.width * zoom) / 2) }}>
        {room.width > 0 && picture}
      </View>
    </Pressable>
  )
}
