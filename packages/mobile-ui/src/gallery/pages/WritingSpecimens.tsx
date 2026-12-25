import { useState } from 'react'
import { View } from 'react-native'
import { NessieAnnotatedText } from '../../inputs/NessieAnnotatedText'
import { NessieFormatBar } from '../../inputs/NessieFormatBar'
import type { NessieFormatItem } from '../../inputs/NessieFormatBar'
import { NessieStyledTextArea } from '../../inputs/NessieStyledTextArea'
import { NessieTextDiff } from '../../inputs/NessieTextDiff'
import type { NessieTextChange } from '../../inputs/text-diff'
import type { IconName } from '../../theme/icons.generated'
import type { NessieRichRun } from '../../theme/NessieRichText'
import { space } from '../../theme/tokens.generated'
import { noop } from '../furniture'

const formattingExample: NessieRichRun[] = [...'The final version goes to Ana'].map((text, index) => ({
  text, bold: index >= 4 && index < 9, italic: index >= 26,
}))

/** A text of single letters, each with its own style: enough of a document for the formatting buttons to work on. */
export function FormattingSpecimen() {
  const [letters, setLetters] = useState(formattingExample)
  const [selection, setSelection] = useState({ start: 4, end: 13 })
  const chosen = letters.slice(selection.start, selection.end)

  function item(label: string, icon: IconName, mark: 'bold' | 'italic' | 'strike'): NessieFormatItem {
    const isActive = chosen.length > 0 && chosen.every(letter => letter[mark])
    return {
      label, icon, isActive,
      onPress: () => setLetters(letters.map((letter, index) =>
        index >= selection.start && index < selection.end ? { ...letter, [mark]: !isActive } : letter)),
    }
  }

  return (
    <View style={{ gap: space.s4 }}>
      <NessieFormatBar
        items={[
          item('Bold', 'bold', 'bold'), item('Italic', 'italic', 'italic'),
          item('Strikethrough', 'strikethrough', 'strike'), { label: 'Heading 2', title: 'H2', onPress: noop },
        ]}
      />
      <NessieStyledTextArea
        runs={letters}
        selection={selection}
        onSelectionChange={setSelection}
        onEdit={(replaced, text) => {
          const like = letters[replaced.start - 1]
          setLetters([
            ...letters.slice(0, replaced.start), ...text.split('').map(one => ({ ...like, text: one })),
            ...letters.slice(replaced.end),
          ])
          setSelection({ start: replaced.start + text.length, end: replaced.start + text.length })
        }}
        placeholder="Start writing…"
      />
    </View>
  )
}

const diffExample: NessieTextChange[] = [
  { kind: 'same', run: { text: 'Launch plan\n', bold: true } },
  { kind: 'same', run: { text: 'The final version goes to Ana on ' } },
  { kind: 'removed', run: { text: 'Monday' } },
  { kind: 'added', run: { text: 'Tuesday' } },
  { kind: 'same', run: { text: ', with the ' } },
  { kind: 'formatting', run: { text: 'signed', italic: true } },
  { kind: 'same', run: { text: ' contract.\n' } },
  { kind: 'added', run: { text: 'Tomas books the room.' } },
]

export function TextDiffSpecimen() {
  return (
    <NessieTextDiff
      changes={diffExample}
      names={{ removed: 'Removed', added: 'Added', formatting: 'Formatting changed' }}
    />
  )
}

const annotatedExample: NessieRichRun[] = [
  { text: 'The rollout starts on Monday. Ana signs the contract, as ' },
  { text: 'the plan', target: 'https://example.com' },
  { text: ' says.' },
]

export function AnnotatedTextSpecimen() {
  return (
    <NessieAnnotatedText
      runs={annotatedExample}
      marks={[
        { id: 'open', start: 12, end: 28, label: 'View note' },
        { id: 'done', start: 34, end: 52, label: 'View note', isQuiet: true },
      ]}
      selectionAction={{ title: 'Add note', onPress: noop }}
      onOpen={noop}
      onLink={noop}
    />
  )
}
