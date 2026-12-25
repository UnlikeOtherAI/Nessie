import { createContext, useContext, type ReactNode } from 'react'
import { Image, Platform, Text, TextInput, View } from 'react-native'
import type { ImageSourcePropType, TextStyle, ViewStyle } from 'react-native'
import { NessieIcon } from '../theme/primitives'
import type {
  NessieEmailAlign, NessieEmailButton, NessieEmailFace, NessieEmailFrame, NessieEmailNode, NessieEmailPage,
  NessieEmailPicture, NessieEmailRow, NessieEmailSlot, NessieEmailText,
} from './emailCanvas'

export type EmailDrawing = {
  page: NessieEmailPage
  phone: boolean
  scale: number
  pictures: Readonly<Record<string, ImageSourcePropType>>
  /** The block being typed in, and how its words are told to the host. */
  typing?: { name: string; onType: (field: string, words: string) => void } | undefined
  slot: (slot: NessieEmailSlot) => ReactNode
}

export const EmailDrawingContext = createContext<EmailDrawing | null>(null)

function useDrawing(): EmailDrawing {
  const drawing = useContext(EmailDrawingContext)
  if (!drawing) throw new Error('An email node is drawn inside a canvas')
  return drawing
}

const self: Record<NessieEmailAlign, 'flex-start' | 'center' | 'flex-end'> = {
  left: 'flex-start', center: 'center', right: 'flex-end',
}
const down = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const

/** The face a mail app without the web font shows. */
function family(page: NessieEmailPage, face: NessieEmailFace): string | undefined {
  const category = face === 'serif' ? 'serif' : face === 'mono' ? 'monospace'
    : (face === 'heading' ? page.headingFont : page.bodyFont).category
  if (category === 'serif') return Platform.select({ ios: 'Georgia', default: 'serif' })
  if (category === 'monospace') return Platform.select({ ios: 'Menlo', default: 'monospace' })
  if (category === 'handwriting') return Platform.select({ ios: 'Snell Roundhand', default: 'cursive' })
  return Platform.select({ ios: 'Helvetica', default: 'sans-serif' })
}

const weight = (value: number): TextStyle['fontWeight'] => (value >= 600 ? '700' : '400')

export function EmailNodes({ nodes }: { nodes: readonly NessieEmailNode[] }) {
  return nodes.map((node, index) => <EmailNode key={index} node={node} />)
}

function EmailNode({ node }: { node: NessieEmailNode }) {
  const { scale, slot } = useDrawing()
  switch (node.kind) {
    case 'text': return <EmailWords text={node} />
    case 'picture': return <EmailPicture picture={node} />
    case 'button': return <EmailButton button={node} />
    case 'rule':
      return <View style={{ alignSelf: self[node.align], backgroundColor: node.color,
        width: node.length === null ? `${node.share * 100}%` : node.length * scale,
        height: Math.max(0.5, node.thickness * scale) }} />
    case 'space': return <View style={{ height: node.height * scale }} />
    case 'box':
      return <EmailFrame frame={node.frame} style={{
        alignSelf: node.hug || node.width !== null ? self[node.align] : 'stretch',
        width: node.width === null ? undefined : node.width * scale,
      }} />
    case 'row': return <EmailRow row={node} />
    case 'slot': return slot(node)
  }
}

function EmailFrame({ frame, style }: { frame: NessieEmailFrame; style?: ViewStyle }) {
  const { phone, pictures, scale } = useDrawing()
  const [top, right, bottom, left] = (phone && frame.phonePadding) || frame.padding
  const picture = frame.background?.source ? pictures[frame.background.source] : undefined
  const cover = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const
  return (
    <View style={[{
      backgroundColor: frame.fill ?? undefined, borderRadius: frame.radius * scale, minHeight: frame.minHeight * scale,
      paddingTop: top * scale, paddingRight: right * scale, paddingBottom: bottom * scale, paddingLeft: left * scale,
      justifyContent: down[frame.valign],
      // Only a picture is cut to the corners: a place for blocks keeps the ways to add outside.
      overflow: frame.background ? 'hidden' : 'visible',
    }, frame.border && {
      borderColor: frame.border.color, borderStyle: frame.border.dashed ? 'dashed' : 'solid',
      borderWidth: frame.border.width * scale,
    }, style]}>
      {picture
        ? <Image source={picture} resizeMode="cover" style={{ ...cover, width: '100%', height: '100%' }} /> : null}
      {frame.background ? <View style={{ ...cover, backgroundColor: frame.background.veil,
        opacity: frame.background.veilOpacity }} /> : null}
      <EmailNodes nodes={frame.nodes} />
    </View>
  )
}

function EmailRow({ row }: { row: NessieEmailRow }) {
  const { phone, scale } = useDrawing()
  const mode = phone ? row.phone : 'keep'
  const width = (index: number): ViewStyle => {
    const cell = row.cells[index]!
    if (mode === 'stack') return { marginTop: index ? row.stackGap * scale : 0 }
    if (mode === 'pair') return { width: '50%' }
    const share = `${index ? row.gapShare * 100 : 0}%` as const
    const gap: ViewStyle = row.flip && !phone ? { marginRight: share } : { marginLeft: share }
    switch (cell.width) {
      case 'share': return { ...gap, width: `${cell.size * 100}%` }
      case 'fixed': return { ...gap, width: cell.size * scale }
      case 'fill': return { ...gap, flex: 1 }
      case 'hug': return { ...gap, flexShrink: 1 }
    }
  }
  return (
    <View style={{
      alignSelf: row.hug ? self[row.align] : 'stretch', flexWrap: mode === 'pair' ? 'wrap' : 'nowrap',
      flexDirection: mode === 'stack' ? 'column' : row.flip && !phone ? 'row-reverse' : 'row',
    }}>
      {row.cells.map((cell, index) => <EmailFrame key={index} frame={cell.frame} style={width(index)} />)}
    </View>
  )
}

/** The size of the grey frame that waits for a picture. */
const emptyRatio = 536 / 220

function EmailPicture({ picture }: { picture: NessieEmailPicture }) {
  const { pictures, scale } = useDrawing()
  const source = picture.source ? pictures[picture.source] : undefined
  const own = source === undefined ? undefined : Image.resolveAssetSource?.(source)
  const ratio = (own?.width && own.height ? own.width / own.height : picture.ratio) ?? emptyRatio
  const box: ViewStyle = picture.square !== null
    ? { width: picture.square * scale, height: picture.square * scale }
    : picture.height !== null
      ? { width: picture.height * (picture.ratio ?? 1) * scale, height: picture.height * scale }
      : { width: `${picture.share * 100}%`, aspectRatio: ratio,
          maxWidth: picture.maxWidth === null ? undefined : picture.maxWidth * scale }
  return (
    <View accessible={picture.alt !== ''} accessibilityRole="image" accessibilityLabel={picture.alt} style={{
      ...box, alignSelf: self[picture.align], alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
      backgroundColor: source === undefined ? '#e5e7eb' : undefined, borderRadius: picture.radius * scale,
    }}>
      {source === undefined ? <NessieIcon name="image" size="lg" tint="#9ca3af" />
        : <Image source={source} resizeMode="cover" style={{ width: '100%', height: '100%' }} />}
    </View>
  )
}

function EmailButton({ button }: { button: NessieEmailButton }) {
  const { page, scale, typing } = useDrawing()
  const style: TextStyle = {
    color: button.color, fontFamily: family(page, 'body'), fontSize: button.size * scale, fontWeight: '700',
    textAlign: 'center',
  }
  return (
    <View style={{
      alignSelf: button.full ? 'stretch' : self[button.align], backgroundColor: button.background ?? undefined,
      borderColor: button.border ?? undefined, borderRadius: button.radius * scale,
      borderWidth: button.border === null ? 0 : 2 * scale,
      paddingHorizontal: button.paddingX * scale, paddingVertical: button.paddingY * scale,
    }}>
      {typing && button.edit
        ? <EmailField words={button.label} field={button.edit.field} limit={button.edit.limit} style={style} />
        : <Text allowFontScaling={false} style={style}>{button.label || ' '}</Text>}
    </View>
  )
}

function EmailField(props: { words: string; field: string; limit: number; style: TextStyle }) {
  const { typing } = useDrawing()
  return (
    <TextInput
      accessibilityLabel={typing?.name}
      allowFontScaling={false}
      maxLength={props.limit}
      multiline
      onChangeText={(words) => typing?.onType(props.field, words.replace(/\n/g, ' '))}
      scrollEnabled={false}
      style={[props.style, { padding: 0 }]}
      submitBehavior="blurAndSubmit"
      value={props.words}
    />
  )
}

/** Words, each paragraph with its own space, indent and mark. */
function EmailWords({ text }: { text: NessieEmailText }) {
  const { page, phone, scale, typing } = useDrawing()
  const size = (phone && text.phoneSize) || text.size
  const base: TextStyle = {
    color: text.color, fontFamily: family(page, text.face), fontSize: size * scale, fontWeight: weight(text.weight),
    letterSpacing: text.letterSpacing * scale, lineHeight: size * text.lineHeight * scale, textAlign: text.align,
    textTransform: text.uppercase ? 'uppercase' : 'none',
  }
  if (typing && text.edit && !text.edit.rich) {
    const words = text.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join('')).join('\n')
    return <EmailField words={words} field={text.edit.field} limit={text.edit.limit} style={base} />
  }
  return text.paragraphs.map((paragraph, index) => (
    <View key={index} style={[
      { marginTop: paragraph.before * scale, paddingLeft: paragraph.indent * scale },
      paragraph.quote ? { borderLeftColor: '#d1d5db', borderLeftWidth: 3 * scale,
        paddingLeft: Math.max(0, paragraph.indent - 3) * scale } : null,
    ]}>
      {paragraph.marker ? (
        <Text allowFontScaling={false} style={[base, {
          position: 'absolute', left: 0, textAlign: 'right', width: Math.max(0, paragraph.indent - 6) * scale,
        }]}>{paragraph.marker}</Text>
      ) : null}
      <Text allowFontScaling={false} style={[base, { textAlign: paragraph.align ?? text.align }]}>
        {paragraph.runs.map((run, at) => (
          <Text key={at} style={{
            color: run.color ?? text.color, fontFamily: family(page, run.face ?? text.face),
            fontSize: (run.size ?? size) * scale, fontStyle: run.italic ? 'italic' : 'normal',
            fontWeight: weight(run.weight ?? text.weight),
            textDecorationLine: run.underline && run.strike ? 'underline line-through'
              : run.underline ? 'underline' : run.strike ? 'line-through' : 'none',
          }}>{run.text}</Text>
        ))}
        {paragraph.runs.length ? null : ' '}
      </Text>
    </View>
  ))
}
