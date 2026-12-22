import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { ScrollView, Text, TextInput, View } from 'react-native'
import type { TextStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { NessieIconButton } from '../actions/NessieButton'
import { NessieMenu } from '../actions/NessieMenu'
import type { NessieMenuItem } from '../actions/NessieMenu'
import { NessiePageMargin } from '../screens/NessieScreen'
import { NessieSheet } from '../screens/NessieSheet'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessiePressable, NessieText, elevationStyle } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { radius, size, space, typeScale } from '../theme/tokens.generated'
import type { Palette } from '../theme/tokens.generated'
import { fieldChrome, NessieFormField, NessieTextField } from './NessieTextField'
import { inlineMarkers, isRichTextLink, RichMarkdown, richTextChange, richTextCommands } from './rich-markdown'
import type { NessieRichTextCommand, RichEdit, RichSelection } from './rich-markdown'

export type { NessieRichTextCommand } from './rich-markdown'

/** `format` and `attach` name the two buttons of `NessieRichTextBar`; `save` finishes a link. */
export type NessieRichTextLabels = {
  command: (command: NessieRichTextCommand) => string
  linkUrl: string
  save: string
  format: string
  attach: string
}

/**
 * What a rich text editor and the `NessieRichTextBar` that formats it share. A screen that shows
 * the bar calls `useNessieRichTextState` and passes the result to both.
 */
export type NessieRichTextState = {
  /** The text has the caret. Show the bar while this is true. */
  isFocused: boolean
  /** Internal: the format the next typed character takes. */
  pending: NessieRichTextCommand | undefined
  /** Internal */
  setFocused: (focused: boolean) => void
  /** Internal */
  setPending: (command: NessieRichTextCommand | undefined) => void
  /** Internal: applies a command to the selection of the editor that is mounted. */
  choose: RefObject<(command: NessieRichTextCommand) => void>
}

export function useNessieRichTextState(): NessieRichTextState {
  const [isFocused, setFocused] = useState(false)
  const [pending, setPending] = useState<NessieRichTextCommand>()
  const choose = useRef<(command: NessieRichTextCommand) => void>(() => undefined)
  return useMemo(() => ({ isFocused, pending, setFocused, setPending, choose }), [isFocused, pending])
}

/** The headings have no icon and are written out: H2, H3. */
const commandIcons: Partial<Record<NessieRichTextCommand, IconName>> = {
  bold: 'bold', italic: 'italic', bulletList: 'list', numberedList: 'numberedList', quote: 'quote',
  inlineCode: 'code', codeBlock: 'codeBlock', link: 'link',
}

function richRuns(model: RichMarkdown, palette: Palette) {
  const styles: Record<string, TextStyle> = {
    bold: { fontWeight: 'bold' },
    italic: { fontStyle: 'italic' },
    heading2: typeScale.title,
    heading3: typeScale.heading,
    quote: { color: palette.inkMuted },
    link: { color: palette.link, textDecorationLine: 'underline' },
    inlineCode: { fontFamily: 'monospace', backgroundColor: palette.surfaceRaised },
  }
  const spans = model.spans.flatMap(span => {
    const style = styles[span.style === 'media' ? 'link' : span.style === 'codeBlock' ? 'inlineCode' : span.style]
    if (!style) return []
    return [{ start: model.displayOffset(span.inner.start), end: model.displayOffset(span.inner.end), style }]
  })
  const edges = [...new Set([0, model.text.length, ...spans.flatMap(span => [span.start, span.end])])]
    .sort((a, b) => a - b)
  return edges.slice(0, -1).map((start, i) => ({
    start,
    text: model.text.slice(start, edges[i + 1]),
    style: spans.filter(span => start >= span.start && start < span.end).map(span => span.style),
  }))
}

/**
 * Edits stored email Markdown with the platform's text selection. It is as tall as what is written:
 * the screen around it scrolls, never the text inside it. `field` is a labelled field in a form with
 * its formatting row above it. `page` is the body of a letter, with no label, frame or row; the
 * screen shows a `NessieRichTextBar` as its bottom bar while the text is edited.
 */
export function NessieRichTextEditor(props: {
  value: string
  onChangeText: (markdown: string) => void
  label: string
  labels: NessieRichTextLabels
  variant?: 'field' | 'page'
  /** The state the screen's `NessieRichTextBar` uses. A field formats itself and needs none. */
  state?: NessieRichTextState
}) {
  const { value, onChangeText, label, labels, variant = 'field' } = props
  const palette = useNessiePalette()
  const own = useNessieRichTextState()
  const state = props.state ?? own
  const { pending, setPending, choose: chooser } = state
  const model = useMemo(() => new RichMarkdown(value), [value])
  const runs = useMemo(() => richRuns(model, palette), [model, palette])
  const input = useRef<TextInput>(null)
  const selection = useRef<RichSelection>({ start: 0, end: 0 })
  const [requested, setRequested] = useState<RichSelection>()
  const [link, setLink] = useState<{ selection: RichSelection; href: string }>()

  function save(edit: RichEdit) {
    const next = new RichMarkdown(edit.source)
    const caret = { start: next.displayOffset(edit.selection.start), end: next.displayOffset(edit.selection.end) }
    selection.current = caret
    setRequested(caret)
    onChangeText(edit.source)
  }

  function choose(command: NessieRichTextCommand) {
    if (command === 'link') {
      setLink({ selection: selection.current, href: model.linkDestination(selection.current) })
      return
    }
    const edit = model.apply(command, selection.current)
    if (edit) save(edit)
    setPending(!edit && inlineMarkers[command] && pending !== command ? command : undefined)
    input.current?.focus()
  }

  useEffect(() => {
    chooser.current = choose
  })

  function closeLink() {
    setLink(undefined)
    input.current?.focus()
  }

  const text = (
    <TextInput
      ref={input}
      multiline
      scrollEnabled={false}
      accessibilityLabel={label}
      placeholder={variant === 'page' ? label : undefined}
      placeholderTextColor={palette.inkSubtle}
      selection={requested}
      onSelectionChange={event => {
        selection.current = event.nativeEvent.selection
        setRequested(undefined)
      }}
      onChangeText={next => {
        if (next === model.text) return
        const [replaced, inserted] = richTextChange(model.text, next, selection.current)
        save(model.literalEdit(replaced, inserted, pending && inlineMarkers[pending]))
        if (inserted) setPending(undefined)
      }}
      onFocus={() => state.setFocused(true)}
      onBlur={() => state.setFocused(false)}
      selectionColor={palette.link}
      textAlignVertical="top"
      style={[
        typeScale.body,
        variant === 'field'
          ? { flex: 1, minHeight: size.controlRegular * 3, paddingVertical: space.s8 }
          : { minHeight: size.controlRegular * 2, padding: 0 },
        { color: palette.ink },
      ]}
    >
      <Text>{runs.map(run => <Text key={run.start} style={run.style}>{run.text}</Text>)}</Text>
    </TextInput>
  )

  return (
    <>
      {variant === 'field' ? (
        <NessieFormField label={label}>
          <RichTextCommands state={state} labels={labels} />
          <View style={fieldChrome(palette, { focused: state.isFocused, hasError: false })}>{text}</View>
        </NessieFormField>
      ) : text}
      <NessieSheet
        title={labels.command('link')}
        isPresented={link !== undefined}
        onClose={closeLink}
        confirm={{
          title: labels.save,
          disabled: !link || (!isRichTextLink(link.href) &&
            !(link.href === '' && model.linkDestination(link.selection))),
          onPress: () => {
            const edit = link && model.apply('link', link.selection, link.href)
            if (edit) save(edit)
            closeLink()
          },
        }}
      >
        <NessiePageMargin>
          <NessieTextField
            placeholder={labels.linkUrl}
            value={link?.href ?? ''}
            onChangeText={href => setLink(current => current && { ...current, href })}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
          />
        </NessiePageMargin>
      </NessieSheet>
    </>
  )
}

/** The formatting buttons themselves, for the row of a field and for the bar of a page. */
function RichTextCommands(props: { state: NessieRichTextState; labels: NessieRichTextLabels }) {
  const { state, labels } = props
  const palette = useNessiePalette()
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      style={{ flexGrow: 0, flexShrink: 1 }}
    >
      {richTextCommands.map(command => {
        const active = state.pending === command
        const tint = active ? palette.link : palette.ink
        const icon = commandIcons[command]
        return (
          <NessiePressable
            key={command}
            feedback="fade"
            accessibilityLabel={labels.command(command)}
            accessibilityState={{ selected: active }}
            onPress={() => state.choose.current(command)}
            style={{
              minHeight: size.touchTarget, minWidth: size.touchTarget, alignItems: 'center', justifyContent: 'center',
            }}
          >
            <View
              style={{
                width: size.controlCompact, height: size.controlCompact, borderRadius: radius.full,
                alignItems: 'center', justifyContent: 'center',
                backgroundColor: active ? palette.accentSoft : 'transparent',
              }}
            >
              {icon
                ? <NessieIcon name={icon} tint={tint} />
                : <NessieText variant="bodyStrong" tint={tint}>{command === 'heading2' ? 'H2' : 'H3'}</NessieText>}
            </View>
          </NessiePressable>
        )
      })}
    </ScrollView>
  )
}

/**
 * The tools of a page being written, on a pill above the keyboard: formatting, and what can be
 * attached. Pass it as the `bottomBar` of a `NessieScreen`, and only while the state `isFocused`.
 * With no `attachments` there is no paperclip; `showsCommands` opens it with the formatting out.
 *
 * In SwiftUI and Compose the page shows through around the pill. A React Native scroll view cannot be
 * told what covers its lower edge, so here the pill keeps a strip of its own and never hides the caret.
 */
export function NessieRichTextBar(props: {
  state: NessieRichTextState
  labels: NessieRichTextLabels
  attachments?: NessieMenuItem[]
  showsCommands?: boolean
}) {
  const { state, labels, attachments = [] } = props
  const palette = useNessiePalette()
  const insets = useSafeAreaInsets()
  const [open, setOpen] = useState(props.showsCommands ?? false)
  return (
    <View
      style={{
        width: '100%', maxWidth: size.readableWidth, alignSelf: 'center', alignItems: 'flex-end',
        paddingHorizontal: space.s16, paddingTop: space.s8, paddingBottom: insets.bottom + space.s8,
      }}
    >
      <View
        style={[
          {
            maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: space.s4,
            paddingHorizontal: space.s8, borderRadius: radius.full, borderWidth: size.borderWidth,
            borderColor: palette.border, backgroundColor: palette.surface,
          },
          elevationStyle('floating'),
        ]}
      >
        <NessieIconButton
          icon="textFormat"
          label={labels.format}
          variant={open ? 'tinted' : 'plain'}
          onPress={() => setOpen(!open)}
        />
        {open ? <RichTextCommands state={state} labels={labels} /> : null}
        {attachments.length > 0 ? (
          <NessieMenu label={labels.attach} sections={[attachments]}>
            <View
              style={{
                width: size.touchTarget, height: size.touchTarget, alignItems: 'center', justifyContent: 'center',
              }}
            >
              <NessieIcon name="attachment" size="lg" />
            </View>
          </NessieMenu>
        ) : null}
      </View>
    </View>
  )
}
