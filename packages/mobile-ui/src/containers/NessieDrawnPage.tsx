import { useState } from 'react'
import { Image, Pressable, ScrollView, Text, View } from 'react-native'
import { drawnWords, type DrawnBox, type DrawnDocument } from './drawnPage'
import { drawnTextStyle, drawnViewStyle } from './drawnStyle'
import { NessieVectorImage } from './NessieVectorImage'

export type NessieDrawnPageProps = {
  document: DrawnDocument
  /** Addresses of the pictures the host could read, by the keys the page uses. */
  pictures?: Record<string, string>
  label?: string
  /** `fitted`: as wide as the column. `explorable`: scrolls at the width the page was designed for. */
  style?: 'fitted' | 'explorable'
  /** Gets the name of what was tapped. */
  onAction?: (action: string) => void
}

type Shared = Pick<NessieDrawnPageProps, 'pictures' | 'onAction'>

function Content({ box, pictures, onAction }: Shared & { box: DrawnBox }) {
  if (box.runs) {
    const first = box.runs[0]
    return (
      <Text allowFontScaling={false} numberOfLines={box.single ? 1 : undefined}
        ellipsizeMode={box.cut ? 'tail' : 'clip'}
        style={[first && drawnTextStyle(first, box.line), { textAlign: box.words === 'center' ? 'center'
          : box.words === 'end' ? 'right' : 'left' }]}>
        {box.runs.map((run, index) => (
          <Text key={index} style={drawnTextStyle(run, box.line)}
            {...(run.action && onAction ? { onPress: () => onAction(run.action!), accessibilityRole: 'link' } : {})}>
            {run.text}
          </Text>
        ))}
      </Text>
    )
  }
  if (box.picture) {
    const uri = pictures?.[box.picture.key]
    const { width = 120, height = 80, fit = 'fill' } = box.picture
    return uri ? <Image source={{ uri }} resizeMode={fit === 'fill' ? 'stretch' : fit} accessible={false}
      style={{ width: box.width ? '100%' : width, height: box.height ? '100%' : height }} /> : null
  }
  if (box.drawing) return <NessieVectorImage source={box.drawing.svg} paper={false} />
  return box.children?.map((child, index) => (
    <Box key={index} box={child} within={box} pictures={pictures} onAction={onAction} />
  ))
}

function Box({ box, within, pictures, onAction }: Shared & { box: DrawnBox; within?: DrawnBox }) {
  const style = drawnViewStyle(box, within)
  const content = <Content box={box} pictures={pictures} onAction={onAction} />
  if (box.action && onAction) {
    return (
      <Pressable onPress={() => onAction(box.action!)} style={style} accessibilityLabel={drawnWords(box)}
        accessibilityRole={box.role === 'link' ? 'link' : 'button'}>
        {content}
      </Pressable>
    )
  }
  return (
    <View style={style} accessible={box.role === 'heading'} importantForAccessibility={box.silent ? 'no-hide-descendants'
      : 'auto'} accessibilityElementsHidden={box.silent} accessibilityLabel={box.label}
    accessibilityRole={box.role === 'heading' ? 'header' : undefined}>
      {content}
    </View>
  )
}

/**
 * Shows a page somebody else designed, a wireframe or an HTML file. React Native's own layout stands in for the
 * page's: grids become rows that wrap. Gradients, shadows, boxes beside others and scrolling to a place on the page
 * need the SwiftUI or Compose half.
 */
export function NessieDrawnPage({
  document, pictures, label, style = 'fitted', onAction,
}: NessieDrawnPageProps) {
  const [room, measure] = useState(0)
  const [height, grow] = useState(0)
  const width = document.width ?? room
  const zoom = style === 'explorable' || width === 0 ? 1 : Math.min(1, room / width)
  const page = room > 0 && (
    <View onLayout={event => grow(event.nativeEvent.layout.height)}
      style={{ width, transformOrigin: 'top left', transform: [{ scale: zoom }] }}>
      <Box box={document.root} pictures={pictures} onAction={onAction} />
      {document.layers?.map((layer, index) => (
        <Box key={index} box={layer.box} pictures={pictures} onAction={onAction} />
      ))}
    </View>
  )
  const ground = document.fill ?? '#ffffff'
  if (style === 'explorable') {
    return (
      <ScrollView accessibilityLabel={label} style={{ flex: 1, backgroundColor: ground }}
        onLayout={event => measure(event.nativeEvent.layout.width)}>
        <ScrollView horizontal>{page}</ScrollView>
      </ScrollView>
    )
  }
  return (
    <View accessibilityLabel={label} onLayout={event => measure(event.nativeEvent.layout.width)}
      style={{ overflow: 'hidden', backgroundColor: ground, height: height > 0 ? height * zoom : undefined }}>
      {page}
    </View>
  )
}
