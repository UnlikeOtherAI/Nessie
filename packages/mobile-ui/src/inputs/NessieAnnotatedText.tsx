import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { NessieButton } from '../actions/NessieButton'
import { richRunStyle } from '../theme/NessieRichText'
import type { NessieRichRun } from '../theme/NessieRichText'
import { useNessiePalette, useNessieType } from '../theme/theme'
import { space } from '../theme/tokens.generated'
import type { TextStyleName } from '../theme/tokens.generated'
import type { NessieTextSelection } from './NessieStyledTextArea'
import { markedPieces, textTarget } from './text-marks'
import type { NessieTextMark } from './text-marks'

/**
 * A line of running text to read, with passages marked in it. A tap on a mark opens it and a tap on a link follows
 * the link. While words are selected, `selectionAction` and the marks they touch stand under the text. A screen
 * reader finds the marks, the links and the action, for the whole line, among the actions of the text.
 */
export function NessieAnnotatedText({
  runs, marks, variant = 'body', isHeading = false, selectionAction, onOpen, onLink,
}: {
  runs: readonly NessieRichRun[]
  marks: readonly NessieTextMark[]
  variant?: TextStyleName
  isHeading?: boolean
  /** What a person can do with the words they selected. */
  selectionAction?: { title: string; onPress: (selection: NessieTextSelection) => void }
  onOpen: (id: string) => void
  onLink: (target: string) => void
}) {
  const palette = useNessiePalette()
  const type = useNessieType()
  const [selection, setSelection] = useState<NessieTextSelection>({ start: 0, end: 0 })
  const words = runs.map(run => run.text).join('')
  const touched = marks.filter(mark => mark.start < selection.end && mark.end > selection.start)
  const hasWords = words.slice(selection.start, selection.end).trim() !== ''
  const follow = (offset: number) => {
    const target = textTarget(offset, runs, marks)
    if (target?.isMark) onOpen(target.id)
    else if (target) onLink(target.id)
  }
  const actions = [
    ...marks.map(mark => ({
      label: `${mark.label}: ${words.slice(mark.start, mark.end)}`, run: () => onOpen(mark.id),
    })),
    ...runs.flatMap(({ text, target }) => target === undefined ? [] : [{ label: text, run: () => onLink(target) }]),
    ...(selectionAction && words
      ? [{ label: selectionAction.title, run: () => selectionAction.onPress({ start: 0, end: words.length }) }] : []),
  ]
  return (
    <View style={{ gap: space.s4 }}>
      {/* Text says nothing about a selection in React Native. A field without a keyboard does, and takes no edit. */}
      <TextInput
        multiline
        scrollEnabled={false}
        showSoftInputOnFocus={false}
        caretHidden
        accessibilityRole={isHeading ? 'header' : 'text'}
        accessibilityLabel={words}
        accessibilityActions={actions.map(({ label }, index) => ({ name: String(index), label }))}
        onAccessibilityAction={event => actions[Number(event.nativeEvent.actionName)]?.run()}
        onSelectionChange={event => {
          const next = event.nativeEvent.selection
          setSelection(next)
          if (next.start === next.end) follow(next.start)
        }}
        style={[type[variant], { color: palette.ink, padding: 0 }]}
      >
        {markedPieces(runs, marks).map(({ run, mark }, index) => (
          <Text
            key={index}
            style={[richRunStyle(run, palette), mark && {
              backgroundColor: mark.isQuiet ? palette.surfacePressed : palette.accentSoft,
              textDecorationLine: 'underline',
            }]}
          >
            {run.text}
          </Text>
        ))}
      </TextInput>
      {hasWords && (selectionAction !== undefined || touched.length > 0) && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s8 }}>
          {selectionAction && (
            <NessieButton title={selectionAction.title} size="compact" onPress={() => selectionAction.onPress(selection)} />
          )}
          {touched.map(mark => (
            <NessieButton key={mark.id} title={mark.label} size="compact" onPress={() => onOpen(mark.id)} />
          ))}
        </View>
      )}
    </View>
  )
}
