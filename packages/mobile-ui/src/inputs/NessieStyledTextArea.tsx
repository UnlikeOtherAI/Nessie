import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { richRunStyle } from '../theme/NessieRichText'
import type { NessieRichRun } from '../theme/NessieRichText'
import { useNessiePalette, useNessieType } from '../theme/theme'
import { size, space } from '../theme/tokens.generated'
import { fieldChrome } from './NessieTextField'
import { richTextChange } from './rich-markdown'

export type NessieTextSelection = { start: number; end: number }

const isSame = (one: NessieTextSelection, other: NessieTextSelection) =>
  one.start === other.start && one.end === other.end

/**
 * Several lines of text in which single words are bold, struck through, a link and so on, as tall as what
 * is written. The host keeps the text in its own form: `onEdit` gives every change as the characters that
 * were replaced and what took their place. The host applies it, sets `selection` to where the caret then
 * stands, and passes the new `runs`. So everything a person did not touch stays exactly as it was.
 * `onSelectionChange` reports a caret or a selection a person moved. Put a `NessieFormatBar` above it.
 */
export function NessieStyledTextArea(props: {
  runs: readonly NessieRichRun[]
  selection: NessieTextSelection
  onSelectionChange: (selection: NessieTextSelection) => void
  onEdit: (replaced: NessieTextSelection, text: string) => void
  placeholder: string
  takesFocus?: boolean
}) {
  const { runs, selection, onSelectionChange, onEdit, placeholder, takesFocus = false } = props
  const palette = useNessiePalette()
  const type = useNessieType()
  const [focused, setFocused] = useState(false)
  const text = runs.map(run => run.text).join('')
  // Where the field itself last said its caret is. It is only told where to put it when the host says otherwise.
  const [caret, setCaret] = useState(selection)
  return (
    <View style={fieldChrome(palette, { focused, hasError: false })}>
      <TextInput
        multiline
        scrollEnabled={false}
        autoFocus={takesFocus}
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={palette.inkSubtle}
        selection={isSame(caret, selection) ? undefined : selection}
        onSelectionChange={event => {
          const next = event.nativeEvent.selection
          setCaret(next)
          if (!isSame(next, selection)) onSelectionChange(next)
        }}
        onChangeText={next => {
          if (next === text) return
          const [replaced, inserted] = richTextChange(text, next, caret)
          onEdit(replaced, inserted)
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        selectionColor={palette.link}
        textAlignVertical="top"
        style={[
          type.body,
          { flex: 1, minHeight: size.controlRegular, paddingVertical: space.s12, color: palette.ink },
        ]}
      >
        <Text>
          {runs.map((run, index) => <Text key={index} style={richRunStyle(run, palette)}>{run.text}</Text>)}
        </Text>
      </TextInput>
    </View>
  )
}
