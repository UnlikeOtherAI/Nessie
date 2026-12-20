import { useMemo, useRef, useState } from 'react'
import { ScrollView, Text, TextInput, View } from 'react-native'
import type { TextStyle } from 'react-native'
import { NessieButton } from '../actions/NessieButton'
import { NessiePressable, NessieText } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { radius, size, space, typeScale } from '../theme/tokens.generated'
import type { Palette } from '../theme/tokens.generated'
import { fieldChrome, NessieFormField, NessieTextField } from './NessieTextField'
import { inlineMarkers, isRichTextLink, RichMarkdown, richTextChange, richTextCommands } from './rich-markdown'
import type { NessieRichTextCommand, RichEdit, RichSelection } from './rich-markdown'

export type { NessieRichTextCommand } from './rich-markdown'

export type NessieRichTextLabels = {
  command: (command: NessieRichTextCommand) => string
  linkUrl: string
  save: string
  cancel: string
}

const symbols: Record<NessieRichTextCommand, string> = {
  bold: 'B', italic: '𝑰', heading2: 'H2', heading3: 'H3', bulletList: '•', numberedList: '1.',
  quote: '❯', inlineCode: '</>', codeBlock: '{ }', link: '🔗',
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

/** Edits stored email Markdown with the platform's text selection. */
export function NessieRichTextEditor(props: {
  value: string
  onChangeText: (markdown: string) => void
  label: string
  labels: NessieRichTextLabels
}) {
  const { value, onChangeText, label, labels } = props
  const palette = useNessiePalette()
  const model = useMemo(() => new RichMarkdown(value), [value])
  const runs = useMemo(() => richRuns(model, palette), [model, palette])
  const input = useRef<TextInput>(null)
  const selection = useRef<RichSelection>({ start: 0, end: 0 })
  const [requested, setRequested] = useState<RichSelection>()
  const [pending, setPending] = useState<NessieRichTextCommand>()
  const [link, setLink] = useState<{ selection: RichSelection; href: string }>()
  const [focused, setFocused] = useState(false)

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

  return (
    <NessieFormField label={label}>
      <ScrollView horizontal keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: space.s4 }}>
        {richTextCommands.map(command => (
          <NessiePressable
            key={command}
            accessibilityLabel={labels.command(command)}
            accessibilityState={{ selected: pending === command }}
            onPress={() => choose(command)}
            style={{
              minHeight: size.touchTarget, minWidth: size.touchTarget, alignItems: 'center', justifyContent: 'center',
              borderWidth: size.borderWidth, borderColor: palette.border, borderRadius: radius.md,
              backgroundColor: pending === command ? palette.accentSoft : palette.surface,
            }}
          >
            <NessieText variant="bodyStrong">{symbols[command]}</NessieText>
          </NessiePressable>
        ))}
      </ScrollView>
      {link ? (
        <View style={{ gap: space.s6 }}>
          <NessieTextField
            placeholder={labels.linkUrl}
            value={link.href}
            onChangeText={href => setLink({ ...link, href })}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={{ flexDirection: 'row', gap: space.s8 }}>
            <NessieButton
              title={labels.save}
              disabled={!isRichTextLink(link.href) && !(link.href === '' && model.linkDestination(link.selection))}
              onPress={() => {
                const edit = model.apply('link', link.selection, link.href)
                if (edit) save(edit)
                setLink(undefined)
                input.current?.focus()
              }}
            />
            <NessieButton title={labels.cancel} onPress={() => setLink(undefined)} />
          </View>
        </View>
      ) : null}
      <View style={fieldChrome(palette, { focused, hasError: false })}>
        <TextInput
          ref={input}
          multiline
          accessibilityLabel={label}
          selection={requested}
          onSelectionChange={event => {
            selection.current = event.nativeEvent.selection
            setRequested(undefined)
          }}
          onChangeText={text => {
            if (text === model.text) return
            const [replaced, inserted] = richTextChange(model.text, text, selection.current)
            save(model.literalEdit(replaced, inserted, pending && inlineMarkers[pending]))
            if (inserted) setPending(undefined)
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          selectionColor={palette.link}
          textAlignVertical="top"
          style={[typeScale.body, {
            flex: 1, minHeight: size.controlRegular * 3, maxHeight: size.controlRegular * 7, color: palette.ink,
            paddingVertical: space.s8,
          }]}
        >
          <Text>{runs.map(run => <Text key={run.start} style={run.style}>{run.text}</Text>)}</Text>
        </TextInput>
      </View>
    </NessieFormField>
  )
}
