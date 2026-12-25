import { useState, type ReactNode } from 'react'
import { View } from 'react-native'
import type { AccessibilityActionEvent, ImageSourcePropType } from 'react-native'
import { NessieButton } from '../actions/NessieButton'
import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { NessieThemeProvider, builtInTheme, useNessiePalette } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'
import {
  emailReach, emailRowSpaces, emailScale, emailWords, type NessieEmailBlock, type NessieEmailPage,
  type NessieEmailPlace, type NessieEmailWidth,
} from './emailCanvas'
import { EmailDrawingContext, EmailNodes, type EmailDrawing } from './emailNodes'

/** What the canvas says while an email is edited, in the reader's language. `name` is what a type is called. */
export type NessieEmailLabels = {
  add: string; addAbove: string; addBelow: string; empty: string; name: (type: string) => string
}
export type NessieEmailAction = { label: string; onPress: () => void }
/**
 * Makes the canvas editable. The host owns the document and draws again what it makes of each report. A block is
 * moved through its `actions` here: the SwiftUI and Compose canvases also drag it.
 */
export type NessieEmailEditor = {
  selection: string | null
  labels: NessieEmailLabels
  onSelect: (block: string | null) => void
  onAdd: (place: NessieEmailPlace) => void
  onType: (block: string, field: string, words: string) => void
  actions?: (block: string) => NessieEmailAction[]
}
type Props = {
  page: NessieEmailPage
  width: NessieEmailWidth
  /** The pictures fetched so far, by the names the page gives them; the rest wait as grey frames. */
  pictures?: Readonly<Record<string, ImageSourcePropType>>
  editor?: NessieEmailEditor
}

const light = builtInTheme('light')
const none = {}

/** An email as its reader sees it, always in its own light colours. With an `editor` its blocks can be changed. */
export function NessieEmailCanvas({ page, width, pictures = none, editor }: Props) {
  const [room, setRoom] = useState(0)
  return (
    <View style={{ backgroundColor: page.background, alignItems: 'center' }}
      onLayout={(event) => setRoom(event.nativeEvent.layout.width)}>
      {room > 0 ? <EmailPage page={page} width={width} pictures={pictures} editor={editor}
        scale={emailScale(room, emailReach(page, width))} /> : null}
    </View>
  )
}

/** The email at one size: its card of blocks and the footer under it. */
function EmailPage({ page, width, pictures = none, editor, scale }: Props & { scale: number }) {
  const phone = width === 'phone'
  const blocks = page.blocks.filter((block) => editor || block.nodes.length)
  const padding = phone ? page.cardPaddingPhone : page.cardPadding
  const spaces = emailRowSpaces(blocks.map((block) => block.wide), padding, page.gap)
  const drawing: EmailDrawing = {
    page, phone, pictures, scale,
    slot: (slot) => {
      const held = slot.blocks.filter((block) => editor || block.nodes.length)
      return (
        <View style={{ gap: page.gap * scale }}>
          {held.map((block, index) => <EmailBlock key={block.id} block={block} drawing={drawing} editor={editor}
            place={{ slot: slot.id, index }} />)}
          {editor && !held.length ? <EmailEmptySlot label={editor.labels.add}
            onAdd={() => editor.onAdd({ slot: slot.id, index: 0 })} /> : null}
        </View>
      )
    },
  }
  return (
    <NessieThemeProvider theme={light}>
      <EmailDrawingContext.Provider value={drawing}>
        <View style={{ direction: 'ltr', paddingVertical: page.marginY * scale,
          width: Math.min(emailReach(page, width) - page.marginX * 2, page.width) * scale }}>
          <View style={{ backgroundColor: page.cardColor, borderRadius: page.cardRadius * scale,
            overflow: editor ? 'visible' : 'hidden', minHeight: padding * 2 * scale }}>
            {blocks.map((block, index) => (
              <View key={block.id} style={{ paddingHorizontal: spaces[index]!.side * scale,
                paddingTop: spaces[index]!.top * scale, paddingBottom: spaces[index]!.bottom * scale }}>
                <EmailBlock block={block} drawing={drawing} editor={editor} place={{ slot: 'root', index }} />
              </View>
            ))}
            {editor ? (
              <View style={{ alignItems: 'center', gap: space.s8, padding: space.s16 }}>
                {blocks.length ? null
                  : <NessieText variant="label" color="inkMuted" align="center">{editor.labels.empty}</NessieText>}
                <NessieButton title={editor.labels.add} icon="plus" variant="plain"
                  onPress={() => editor.onAdd({ slot: 'root', index: blocks.length })} />
              </View>
            ) : null}
          </View>
          <View style={{ paddingHorizontal: page.footerPaddingX * scale, paddingTop: page.marginY * scale }}>
            <EmailNodes nodes={[page.footer]} />
          </View>
        </View>
      </EmailDrawingContext.Provider>
    </NessieThemeProvider>
  )
}

/** One block: only drawn in a preview; in an editor also selected, typed in and added beside. */
function EmailBlock({ block, drawing, editor, place }: {
  block: NessieEmailBlock; drawing: EmailDrawing; editor?: NessieEmailEditor; place: NessieEmailPlace
}) {
  const palette = useNessiePalette()
  if (!editor) return <EmailNodes nodes={block.nodes} />
  const selected = editor.selection === block.id
  const name = editor.labels.name(block.type)
  const actions = editor.actions?.(block.id) ?? []
  const act = (event: AccessibilityActionEvent) =>
    actions.find((action) => action.label === event.nativeEvent.actionName)?.onPress()
  const holds = JSON.stringify(block.nodes).includes('"kind":"slot"')
  const typing = selected
    ? { name, onType: (field: string, words: string) => editor.onType(block.id, field, words) } : undefined
  return (
    <EmailDrawingContext.Provider value={{ ...drawing, typing }}>
      <NessiePressable feedback="fade" accessible={!holds && !selected} accessibilityState={{ selected }}
        accessibilityLabel={[name, emailWords(block)].filter(Boolean).join(', ')}
        accessibilityActions={actions.map(({ label }) => ({ name: label, label }))} onAccessibilityAction={act}
        onPress={() => editor.onSelect(block.id)} style={{ zIndex: selected ? 1 : 0 }}>
        {block.nodes.length ? <EmailNodes nodes={block.nodes} />
          : <NessieText variant="caption" color="inkSubtle" align="center">{name}</NessieText>}
        {selected ? <>
          <View pointerEvents="none" style={{ position: 'absolute', top: -space.s4, right: -space.s4,
            bottom: -space.s4, left: -space.s4, borderWidth: space.s2, borderColor: palette.accent }} />
          <EmailAdd edge="top" label={editor.labels.addAbove} onAdd={() => editor.onAdd(place)} />
          <EmailAdd edge="bottom" label={editor.labels.addBelow}
            onAdd={() => editor.onAdd({ ...place, index: place.index + 1 })} />
        </> : null}
      </NessiePressable>
    </EmailDrawingContext.Provider>
  )
}

function EmailTarget({ label, onAdd, children }: { label: string; onAdd: () => void; children: ReactNode }) {
  return <NessiePressable feedback="fade" accessibilityLabel={label} onPress={onAdd} style={{
    minWidth: size.touchTarget, minHeight: size.touchTarget, alignItems: 'center', justifyContent: 'center',
  }}>{children}</NessiePressable>
}

/** Stands on the block's edge from outside, so it never covers the words being typed. */
function EmailAdd({ edge, label, onAdd }: { edge: 'top' | 'bottom'; label: string; onAdd: () => void }) {
  const palette = useNessiePalette()
  return (
    <View style={[{ position: 'absolute', alignSelf: 'center' },
      { [edge]: -size.touchTarget / 2 - space.s12 }]}>
      <EmailTarget label={label} onAdd={onAdd}>
        <View style={{ width: space.s24, height: space.s24, alignItems: 'center', justifyContent: 'center',
          backgroundColor: palette.accent, borderRadius: radius.full }}>
          <NessieIcon name="plus" size="sm" color="onAccent" />
        </View>
      </EmailTarget>
    </View>
  )
}

/** A column, card or section with nothing in it yet: the one tap that puts something there. */
function EmailEmptySlot({ label, onAdd }: { label: string; onAdd: () => void }) {
  const palette = useNessiePalette()
  return (
    <View style={{ borderColor: palette.borderStrong, borderRadius: radius.sm, borderStyle: 'dashed',
      borderWidth: size.borderWidth, backgroundColor: palette.surface }}>
      <EmailTarget label={label} onAdd={onAdd}><NessieIcon name="plus" color="accent" /></EmailTarget>
    </View>
  )
}

/**
 * A small drawing of an email for a list or a chooser: the canvas at its wide size, from the top, as much as fits.
 * A null `page` is one still being read. Without a `label` a screen reader passes over it.
 */
export function NessieEmailThumbnail({ page, width, height, pictures, label }: {
  page: NessieEmailPage | null; width: number; height: number
  pictures?: Props['pictures']; label?: string
}) {
  const palette = useNessiePalette()
  return (
    <View accessible={label !== undefined} accessibilityRole="image" accessibilityLabel={label}
      importantForAccessibility={label === undefined ? 'no-hide-descendants' : 'yes'}
      accessibilityElementsHidden={label === undefined} pointerEvents="none"
      renderToHardwareTextureAndroid shouldRasterizeIOS
      style={{ width, height, overflow: 'hidden', alignItems: 'center', borderColor: palette.border,
        borderRadius: radius.md, borderWidth: size.borderWidth,
        backgroundColor: page?.background ?? palette.surfaceSunken }}>
      {page ? <View style={{ position: 'absolute', top: 0 }}>
        <EmailPage page={page} width="wide" pictures={pictures} scale={emailScale(width, emailReach(page, 'wide'))} />
      </View> : null}
    </View>
  )
}
