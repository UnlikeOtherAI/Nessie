import { useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { radius, space } from '../theme/tokens.generated'
import {
  readVectorDrawing, vectorStrips, type VectorDrawing, type VectorOutline, type VectorPoint,
} from './vectorDrawing'

export type NessieVectorImageProps = {
  /** The text of the SVG file. Nothing it names is fetched. */
  source: string
  /** Read out; the file's own title stands in for an empty one. */
  label?: string
  /** `fitted`: as wide as the column lets it. `explorable`: scrolls at the size the file asks for. */
  style?: 'fitted' | 'explorable'
  /** Puts the drawing on white, the ground its colours were chosen for. */
  paper?: boolean
  onExpand?: () => void
}

function Stretch({ from, into, color, width }: { from: VectorPoint; into: VectorPoint; color: string; width: number }) {
  const length = Math.hypot(into.x - from.x, into.y - from.y)
  return <View style={{ position: 'absolute', backgroundColor: color, height: width, width: length + width,
    left: (from.x + into.x - length - width) / 2, top: (from.y + into.y - width) / 2, borderRadius: width / 2,
    transform: [{ rotate: `${Math.atan2(into.y - from.y, into.x - from.x)}rad` }] }} />
}

function Outline({ shape }: { shape: VectorOutline }) {
  return (
    <View style={{ position: 'absolute', opacity: shape.opacity }}>
      {shape.fill !== undefined && vectorStrips(shape.lines, 1).map((strip, index) =>
        <View key={index} style={{ position: 'absolute', left: strip.x, top: strip.y, width: strip.width,
          height: strip.height, backgroundColor: shape.fill }} />)}
      {shape.stroke !== undefined && shape.lines.flatMap((line, row) => line.slice(1).map((point, index) => (
        <Stretch key={`${row}-${index}`} from={line[index]!} into={point} color={shape.stroke!}
          width={shape.width} />
      )))}
    </View>
  )
}

function Picture({ drawing }: { drawing: VectorDrawing }) {
  return drawing.items.map((item, index) => item.kind === 'outline' ? <Outline key={index} shape={item} /> : (
    <Text key={index} allowFontScaling={false} style={{ position: 'absolute', color: item.color, opacity: item.opacity,
      fontSize: item.size, lineHeight: item.size * 1.25, top: item.at.y - item.size, width: drawing.width,
      fontWeight: item.bold ? '700' : '400', textAlign: item.anchor === 'middle' ? 'center'
        : item.anchor === 'end' ? 'right' : 'left',
      left: item.at.x - (item.anchor === 'middle' ? drawing.width / 2 : item.anchor === 'end' ? drawing.width : 0) }}>
      {item.text}
    </Text>
  ))
}

/**
 * Shows a drawing from an SVG file. Plain views draw straight stretches and flat colour, so gradients, cuts and arcs
 * need the SwiftUI or Compose half; a file that is no drawing shows nothing.
 */
export function NessieVectorImage({
  source, label = '', style = 'fitted', paper = true, onExpand,
}: NessieVectorImageProps) {
  const drawing = useMemo(() => readVectorDrawing(source), [source])
  const [room, measure] = useState(0)
  if (!drawing) return null
  const padding = paper ? space.s12 : 0
  const zoom = style === 'explorable' ? 1 : Math.min(1, Math.max(0, room - 2 * padding) / drawing.width)
  const ground = paper ? '#ffffff' : 'transparent'
  const picture = (
    <View accessible accessibilityRole="image" accessibilityLabel={label || drawing.title}
      style={{ width: drawing.width * zoom, height: drawing.height * zoom, overflow: 'hidden' }}>
      <View style={{ width: drawing.width, height: drawing.height, transformOrigin: 'top left',
        transform: [{ scale: zoom }] }}>
        <Picture drawing={drawing} />
      </View>
    </View>
  )
  if (style === 'explorable') {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: ground }}>
        <ScrollView horizontal contentContainerStyle={{ padding: space.s16 }}>{picture}</ScrollView>
      </ScrollView>
    )
  }
  return (
    <View onLayout={event => measure(event.nativeEvent.layout.width)}>
      {room > 0 && (
        <Pressable disabled={!onExpand} onPress={onExpand} accessible={false} style={{ alignSelf: 'flex-start', padding,
          borderRadius: paper ? radius.lg : 0, backgroundColor: ground }}>
          {picture}
        </Pressable>
      )}
    </View>
  )
}
