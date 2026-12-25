import { useState } from 'react'
import { View } from 'react-native'
import type { NessieMenuItem } from '../../actions/NessieMenu'
import {
  NessieRichTextBar, NessieRichTextEditor, useNessieRichTextState,
} from '../../inputs/NessieRichTextEditor'
import type { NessieRichTextLabels } from '../../inputs/NessieRichTextEditor'
import { NessieColorPicker } from '../../inputs/NessieColorPicker'
import { NessieDateField } from '../../inputs/NessieDateField'
import { NessieSegmentedControl, NessieSelect, NessieStepper, NessieTabStrip } from '../../inputs/NessieSelect'
import type { NessieOption } from '../../inputs/NessieSelect'
import {
  NessieFormField, NessieInlineField, NessieSearchField, NessieTextArea, NessieTextField,
} from '../../inputs/NessieTextField'
import { NessieText } from '../../theme/primitives'
import { noop, Specimen } from '../furniture'
import { AnnotatedTextSpecimen, FormattingSpecimen, TextDiffSpecimen } from './WritingSpecimens'

const priorities: NessieOption<string>[] = [
  { value: 'low', title: 'Low' },
  { value: 'normal', title: 'Normal' },
  { value: 'high', title: 'High' },
]

const files: NessieMenuItem[] = [{ title: 'Document', icon: 'file', onPress: noop }]

export const richTextExampleLabels: NessieRichTextLabels = {
  command: command => ({
    bold: 'Bold', italic: 'Italic', heading2: 'Heading 2', heading3: 'Heading 3',
    bulletList: 'Bullet list', numberedList: 'Numbered list', quote: 'Quote',
    inlineCode: 'Inline code', codeBlock: 'Code block', link: 'Link',
  })[command],
  linkUrl: 'Link URL',
  save: 'Save',
  format: 'Formatting',
  attach: 'Attach',
}

export function InputsPage() {
  const [name, setName] = useState('Quarterly review')
  const [email, setEmail] = useState('ana@')
  const [secret, setSecret] = useState('hunter2')
  const [empty, setEmpty] = useState('')
  const [notes, setNotes] = useState('Customer asked for the invoice to be split across two cost centres.')
  const [message, setMessage] = useState('## Follow-up\nThanks for the **review**.\n- Send the final invoice')
  const [recipient, setRecipient] = useState('ana@example.com')
  const letter = useNessieRichTextState()
  const [query, setQuery] = useState('invoice')
  const [priority, setPriority] = useState<string | null>('normal')
  const [owner, setOwner] = useState<string | null>(null)
  const [view, setView] = useState('list')
  const [tab, setTab] = useState('open')
  const [seats, setSeats] = useState(3)
  const [due, setDue] = useState(() => new Date(1_797_000_000_000))
  const [colour, setColour] = useState('#2563eb')
  return (
    <>
      <Specimen name="NessieColorPicker" note="Swatches, any colour by channel or hex, and contrast.">
        <NessieColorPicker
          label="Accent"
          value={colour}
          onChange={setColour}
          swatches={[{ value: '#2563eb', name: 'Blue' }, { value: '#54b87a', name: 'Green' }, { value: '#d57578', name: 'Red' }]}
          checks={[{ label: 'White text on it', against: '#ffffff' }]}
        />
      </Specimen>
      <Specimen name="NessieFormField" note="Label above, help or error below. Wraps any input.">
        <NessieFormField label="Title" isRequired help="Shown in the list and in notifications.">
          <NessieTextField placeholder="Add a title" value={name} onChangeText={setName} />
        </NessieFormField>
        <NessieFormField label="Email" error="Enter a full email address.">
          <NessieTextField placeholder="name@company.com" value={email} onChangeText={setEmail} icon="mail" hasError />
        </NessieFormField>
      </Specimen>
      <Specimen name="NessieTextField">
        <NessieTextField placeholder="Placeholder" value={empty} onChangeText={setEmpty} />
        <NessieTextField placeholder="Search people" value={empty} onChangeText={setEmpty} icon="search" />
        <NessieTextField placeholder="API key" value={secret} onChangeText={setSecret} icon="key" isSecure />
        <NessieTextField placeholder="Disabled" value={name} onChangeText={setName} disabled />
      </Specimen>
      <Specimen name="NessieTextArea" note="Grows from its minimum to its maximum, then scrolls.">
        <NessieTextArea placeholder="Add a note" value={notes} onChangeText={setNotes} />
      </Specimen>
      <Specimen
        name="NessieStyledTextArea"
        note="Words in their own styles, with a NessieFormatBar for the ones selected."
      >
        <FormattingSpecimen />
      </Specimen>
      <Specimen name="NessieTextDiff" note="Removed and added words carry a sign and a line, not only a colour.">
        <TextDiffSpecimen />
      </Specimen>
      <Specimen name="NessieAnnotatedText" note="A tap opens a marked passage. Selected words offer an action.">
        <AnnotatedTextSpecimen />
      </Specimen>
      <Specimen name="NessieInlineField" note="A line of a letter's heading, edited in place, with no box." bleeds>
        <View>
          <NessieInlineField label="To" value={recipient} onChangeText={setRecipient} />
          <NessieInlineField label="From">
            <NessieText>robin@example.com</NessieText>
          </NessieInlineField>
        </View>
      </Specimen>
      <Specimen name="NessieRichTextEditor" note="As tall as what is written. A field formats itself.">
        <NessieRichTextEditor
          label="Message" value={message} onChangeText={setMessage} labels={richTextExampleLabels}
        />
      </Specimen>
      <Specimen
        name="NessieRichTextEditor · page"
        note="The body of a letter. The screen shows a NessieRichTextBar for it."
      >
        <NessieRichTextEditor
          variant="page" label="Message" value={message} onChangeText={setMessage} labels={richTextExampleLabels}
          state={letter}
        />
      </Specimen>
      <Specimen
        name="NessieRichTextBar"
        note="Above the keyboard while a page is edited: formatting and files."
        bleeds
      >
        <NessieRichTextBar state={letter} labels={richTextExampleLabels} attachments={files} />
        <NessieRichTextBar state={letter} labels={richTextExampleLabels} attachments={files} showsCommands />
      </Specimen>
      <Specimen name="NessieSearchField" note="Filters the list under it as you type.">
        <NessieSearchField value={query} onChangeText={setQuery} placeholder="Search tickets" />
        <NessieSearchField value={empty} onChangeText={setEmpty} placeholder="Search tickets" />
      </Specimen>
      <Specimen name="NessieSelect" note="A short, fixed list. A long or searchable one: NessieSelectSheet.">
        <NessieSelect placeholder="Priority" value={priority} onChange={setPriority} options={priorities} />
        <NessieSelect
          placeholder="Choose an owner"
          value={owner}
          onChange={setOwner}
          options={[{ value: 'ana', title: 'Ana Novak' }]}
        />
        <NessieSelect placeholder="Choose an owner" value={owner} onChange={setOwner} options={[]} hasError />
      </Specimen>
      <Specimen name="NessieSegmentedControl" note="Two to four views of the same thing.">
        <NessieSegmentedControl
          label="View"
          value={view}
          onChange={setView}
          options={[
            { value: 'list', title: 'List' },
            { value: 'board', title: 'Board' },
            { value: 'calendar', title: 'Calendar' },
          ]}
        />
      </Specimen>
      <Specimen name="NessieTabStrip" note="More than four views, long titles, or counts." bleeds>
        <NessieTabStrip
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'open', title: 'Open', count: 12 },
            { value: 'waiting', title: 'Waiting', count: 4 },
            { value: 'closed', title: 'Closed' },
            { value: 'activity', title: 'Activity' },
            { value: 'files', title: 'Files' },
          ]}
        />
      </Specimen>
      <Specimen name="NessieStepper">
        <NessieStepper label="Seats" value={seats} onChange={setSeats} min={1} max={20} />
      </Specimen>
      <Specimen name="NessieDateField">
        <NessieDateField label="Due" value={due} onChange={setDue} />
        <NessieDateField label="Starts" value={due} onChange={setDue} mode="dateTime" />
      </Specimen>
    </>
  )
}
