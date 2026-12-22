import { useEffect, useState } from 'react'
import { LayoutAnimation, View } from 'react-native'
import { NessieMenu } from '../../actions/NessieMenu'
import {
  NessieRichTextBar, NessieRichTextEditor, useNessieRichTextState,
} from '../../inputs/NessieRichTextEditor'
import { NessieInlineField } from '../../inputs/NessieTextField'
import { NessieTopBar } from '../../screens/NessieBars'
import { NessiePageMargin, NessieScreen } from '../../screens/NessieScreen'
import { useReduceMotion } from '../../states/NessieStates'
import { NessieIcon, NessieText } from '../../theme/primitives'
import { motion, space } from '../../theme/tokens.generated'
import { noop } from '../furniture'
import type { ExampleProps } from '../furniture'
import { richTextExampleLabels } from '../pages/InputsPage'

const FOCUS_MOVE_MS = 200
const senders = ['robin@example.com', 'hello@example.com']
const signature = 'Robin Marsh\nBrightwater Ltd\n+44 20 7946 0018'
const written = `Hello Ana,

the June invoice is ready. You asked for **two cost centres**, so there are two documents:

- Design, 40 hours
- Support, 12 hours

Tell me if either of them should go to somebody else.`

/**
 * A letter edited where it stands. Copy this for an email before it is sent, or any page that is
 * written rather than filled in.
 *
 * Structure: a plain `NessieScreen` with no card and no gap between its lines; the heading in
 * `NessieInlineField`s; the text in a `NessieRichTextEditor` of the `page` variant, which is as tall
 * as what is written; the signature right under it, in the same type, because it is part of what is
 * sent. The page scrolls, never the text. `NessieRichTextBar` stands above the keyboard only while the
 * text is edited. Send is the primary action of the top bar and everything else is in More. What is typed
 * saves itself. Cc shows while an address is edited and stays only when it is filled in.
 */
export function EmailExample(props: ExampleProps) {
  const editor = useNessieRichTextState()
  const reduceMotion = useReduceMotion()
  const [to, setTo] = useState('ana@example.com')
  const [cc, setCc] = useState('')
  const [from, setFrom] = useState(senders[0])
  const [subject, setSubject] = useState('Your invoice for June')
  const [message, setMessage] = useState(written)
  const [address, setAddress] = useState<'to' | 'cc' | null>(null)
  const [addressing, setAddressing] = useState(false)

  const focus = (field: 'to' | 'cc') => (focused: boolean) =>
    setAddress((current) => (focused ? field : current === field ? null : current))

  useEffect(() => {
    const show = (next: boolean) => {
      if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.create(motion.base, 'easeInEaseOut', 'opacity'))
      setAddressing(next)
    }
    if (address !== null) {
      show(true)
      return undefined
    }
    // Moving from To to Cc leaves both of them for a moment.
    const left = setTimeout(() => show(false), FOCUS_MOVE_MS)
    return () => clearTimeout(left)
  }, [address, reduceMotion])

  return (
    <NessieScreen
      gap={space.s0}
      topBar={
        <NessieTopBar
          title="Ana Novak"
          leading={{ kind: 'back', onPress: props.onBack }}
          overflow={[
            [
              { title: 'Schedule', icon: 'calendarClock', onPress: noop },
              { title: 'History', icon: 'history', onPress: noop },
            ],
            [{ title: 'Delete', icon: 'trash', destructive: true, onPress: noop }],
          ]}
          primary={{ icon: 'paperPlane', label: 'Send', onPress: noop }}
        />
      }
      bottomBar={
        editor.isFocused ? (
          <NessieRichTextBar
            state={editor}
            labels={richTextExampleLabels}
            attachments={[
              { title: 'Photo library', icon: 'image', onPress: noop },
              { title: 'Video', icon: 'fileVideo', onPress: noop },
              { title: 'Document', icon: 'file', onPress: noop },
            ]}
          />
        ) : null
      }
    >
      <NessieInlineField label="To" value={to} onChangeText={setTo} onFocusChange={focus('to')} />
      {addressing || cc !== '' ? (
        <NessieInlineField label="Cc" value={cc} onChangeText={setCc} onFocusChange={focus('cc')} />
      ) : null}
      <NessieInlineField label="From">
        <NessieMenu
          label="From"
          sections={[
            senders.map((sender) => ({ title: sender, selected: sender === from, onPress: () => setFrom(sender) })),
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s4 }}>
            <NessieText>{from}</NessieText>
            <NessieIcon name="unfold" size="sm" color="inkSubtle" />
          </View>
        </NessieMenu>
      </NessieInlineField>
      <NessieInlineField label="Subject" value={subject} onChangeText={setSubject} />
      <NessiePageMargin>
        <View style={{ gap: space.s16, paddingTop: space.s16 }}>
          <NessieRichTextEditor
            variant="page"
            label="Message"
            value={message}
            onChangeText={setMessage}
            labels={richTextExampleLabels}
            state={editor}
          />
          <NessieText>{signature}</NessieText>
        </View>
      </NessiePageMargin>
    </NessieScreen>
  )
}
