import { useRef, useState } from 'react'
import { ScrollView } from 'react-native'
import type { NessieMenuItem } from '../../actions/NessieMenu'
import { NessieComposer, NessieMessageRow, NessieTranscriptDivider } from '../../conversation/NessieMessage'
import type { NessieMessageState, NessieReaction } from '../../conversation/NessieMessage'
import { NessieFormField, NessieTextField } from '../../inputs/NessieTextField'
import { NessieListRow } from '../../lists/NessieListRow'
import { NessieSection } from '../../lists/NessieSection'
import { NessieAvatar } from '../../marks/NessiePill'
import { NessieTopBar } from '../../screens/NessieBars'
import { NessieBottomBar, NessiePageMargin, NessieScreen } from '../../screens/NessieScreen'
import { NessieActions, NessieSelectSheet, NessieSheet, nessieConfirm } from '../../screens/NessieSheet'
import { NessieLoadMore } from '../../states/NessieStates'
import type { NessiePagingState, NessieToast } from '../../states/NessieStates'
import { space } from '../../theme/tokens.generated'
import { Frame, noop } from '../furniture'
import type { ExampleProps } from '../furniture'
import { proofPages } from './AttachmentExample'
import { NessieAttachmentPreview } from '../../screens/NessieAttachmentPreview'
import { owners, wait } from './data'

import { RichTextSample } from '../pages/FoundationsPage'

type ExampleMessage = {
  id: number
  author: string
  time: string
  text: string
  isAgent?: boolean
  reactions?: NessieReaction[]
}

const firstMessages: ExampleMessage[] = [
  { id: 1, author: 'Ana Novak', time: '09:41', text: 'Can we split the Brightwater invoice across two cost centres?' },
  {
    id: 2,
    author: 'Billing agent',
    time: '09:42',
    text: 'Yes. I’ve drafted both invoices; they need your approval before I send them.',
    isAgent: true,
    reactions: [{ emoji: '👍', count: 2, isMine: true }],
  },
  { id: 3, author: 'Ben Okoro', time: '09:44', text: 'The purchase order is attached to the ticket.' },
]

const messageMenu: NessieMenuItem[][] = [
  [
    { title: 'Reply in thread', icon: 'reply', onPress: noop },
    { title: 'Copy text', icon: 'copy', onPress: noop },
  ],
]

/**
 * A conversation. Copy this for a channel, a direct message, a ticket’s comments, a customer chat.
 *
 * Structure: `NessieScreen` with `scrolls={false}` holding a `ScrollView` kept at its end;
 * `NessieLoadMore` titled “Earlier messages” as the first row, because history loads backwards and
 * only when asked; `NessieTranscriptDivider`s for days and for where the reader left off;
 * `NessieMessageRow`s; the `NessieComposer` in a `NessieBottomBar`. A message being sent is shown
 * at once and dimmed; one that failed says so under itself with a way to send it again.
 */
export function ConversationExample(props: ExampleProps) {
  const [draft, setDraft] = useState('')
  const [earlier, setEarlier] = useState<NessiePagingState>({ status: 'more' })
  const [messages, setMessages] = useState(firstMessages)
  const [pending, setPending] = useState<ExampleMessage | null>(null)
  const transcript = useRef<ScrollView>(null)

  const send = async () => {
    const text = draft.trim()
    if (pending || text === '') return
    const message = { id: messages.length + 1, author: 'Dana Petrova', time: 'now', text }
    setPending(message)
    setDraft('')
    await wait(700)
    setMessages((sent) => [...sent, message])
    setPending(null)
  }

  const row = (message: ExampleMessage, state: NessieMessageState = { status: 'sent' }) => (
    <NessieMessageRow
      key={message.id}
      author={message.author}
      time={message.time}
      avatar={
        <NessieAvatar
          name={message.author}
          icon={message.isAgent ? 'bot' : undefined}
          shape={message.isAgent ? 'tile' : 'circle'}
        />
      }
      text={message.id === 3 ? undefined : message.text}
      tag={message.isAgent ? 'Agent' : undefined}
      state={state}
      reactions={message.reactions}
      menu={messageMenu}
    >
      {/* NessieRichText uses the message content slot so links stay in the paragraph. */}
      {message.id === 3 && <RichTextSample />}
    </NessieMessageRow>
  )

  return (
    <NessieScreen
      width="full"
      scrolls={false}
      topBar={
        <NessieTopBar
          title="#finance"
          leading={{ kind: 'back', onPress: props.onBack }}
          actions={[{ icon: 'search', label: 'Search', onPress: noop }]}
          overflow={[
            [
              { title: 'Members', icon: 'users', onPress: noop },
              { title: 'Mute', icon: 'mute', onPress: noop },
            ],
          ]}
        />
      }
      bottomBar={
        <NessieBottomBar>
          <NessieComposer
            value={draft}
            isBusy={pending !== null}
            onChangeText={setDraft}
            placeholder="Message #finance"
            leading={{ icon: 'plusCircle', label: 'Add', onPress: noop }}
            trailing={{ icon: 'microphone', label: 'Dictate', onPress: noop }}
            onSend={() => void send()}
          />
        </NessieBottomBar>
      }
    >
      <ScrollView
        ref={transcript}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => transcript.current?.scrollToEnd({ animated: false })}
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', paddingVertical: space.s8 }}
      >
        <NessieLoadMore state={earlier} title="Earlier messages" onPress={() => setEarlier({ status: 'finished' })} />
        <NessieTranscriptDivider label="Today" />
        {messages.slice(0, 2).map((message) => row(message))}
        <NessieTranscriptDivider label="New messages" mark="unread" />
        {messages.slice(2).map((message) => row(message))}
        {pending ? row(pending, { status: 'sending' }) : null}
      </ScrollView>
    </NessieScreen>
  )
}

/**
 * Everything that opens over a screen. Copy the one that fits; do not invent a fifth.
 *
 * - `NessieSheet`: a short task that returns here. With a `confirm` action it shows Cancel and that
 *   action; without one it shows Close.
 * - `NessieSelectSheet`: picking from a long list.
 * - `nessieConfirm`: before something that cannot be taken back. The button names the act.
 * - `NessieActions`: a few ways to go on from one tap.
 * - `NessieAttachmentPreview`: a local attachment shown in a large sheet.
 * - `toast` on `NessieScreen`: a passing confirmation, with one action to take it back.
 */
export function OverlaysExample(props: ExampleProps) {
  const [showPreview, setShowPreview] = useState(false)
  const [proofPage, setProofPage] = useState(1)
  const [showRename, setShowRename] = useState(false)
  const [showOwner, setShowOwner] = useState(false)
  const [showActions, setShowActions] = useState(false)
  const [toast, setToast] = useState<NessieToast | null>(null)
  const [name, setName] = useState('Northwind Trading')
  const [owner, setOwner] = useState<string | null>('Ana Novak')

  const confirmDelete = () =>
    nessieConfirm({
      title: 'Delete Northwind Trading?',
      message: 'Its tickets and invoices are kept. This cannot be undone.',
      confirmTitle: 'Delete client',
      cancelTitle: 'Keep client',
      onConfirm: () => setToast({ message: 'Client deleted' }),
    })

  return (
    <>
      <NessieScreen
        surface="grouped"
        topBar={<NessieTopBar title="Client" leading={{ kind: 'back', onPress: props.onBack }} />}
        toast={toast}
        onDismissToast={() => setToast(null)}
      >
        <NessieSection title="Sheets" footer="A sheet is for a task that ends where it started.">
          <NessieListRow
            title="Proof.pdf"
            leading={{ kind: 'icon', name: 'fileText' }}
            accessory={{ kind: 'chevron' }}
            onPress={() => setShowPreview(true)}
          />
          <NessieListRow
            title="Rename"
            leading={{ kind: 'icon', name: 'pencil' }}
            accessory={{ kind: 'value', text: name }}
            onPress={() => setShowRename(true)}
          />
          <NessieListRow
            title="Owner"
            leading={{ kind: 'icon', name: 'person' }}
            accessory={{ kind: 'value', text: owner ?? 'No one' }}
            onPress={() => setShowOwner(true)}
          />
        </NessieSection>
        <NessieSection title="Dialogs">
          <NessieListRow
            title="Share or export"
            leading={{ kind: 'icon', name: 'share' }}
            accessory={{ kind: 'chevron' }}
            onPress={() => setShowActions(true)}
          />
          <NessieListRow
            title="Delete client"
            leading={{ kind: 'icon', name: 'trash', tone: 'danger' }}
            destructive
            onPress={confirmDelete}
          />
        </NessieSection>
        <NessieSection title="Toast">
          <NessieListRow
            title="Archive"
            leading={{ kind: 'icon', name: 'archive' }}
            onPress={() => setToast({ message: 'Client archived', actionTitle: 'Undo' })}
          />
        </NessieSection>
      </NessieScreen>
      <NessieSheet title="Proof.pdf" isPresented={showPreview} onClose={() => setShowPreview(false)} scrolls={false}>
        <Frame height={300}>
          <NessieAttachmentPreview
            title="Proof.pdf"
            image={{ uri: `data:image/png;base64,${proofPages[proofPage - 1]}` }}
            loadingLabel="Loading…"
            page={proofPage}
            pageCount={proofPages.length}
            onPageChange={setProofPage}
          />
        </Frame>
      </NessieSheet>
      <NessieSheet
        title="Rename client"
        isPresented={showRename}
        onClose={() => setShowRename(false)}
        confirm={{ title: 'Save', disabled: name === '', onPress: () => setShowRename(false) }}
      >
        <NessiePageMargin>
          <NessieFormField label="Name" isRequired>
            <NessieTextField placeholder="Client name" value={name} onChangeText={setName} />
          </NessieFormField>
        </NessiePageMargin>
      </NessieSheet>
      <NessieSelectSheet
        title="Owner"
        isPresented={showOwner}
        onClose={() => setShowOwner(false)}
        options={owners.map((person) => ({ value: person, title: person }))}
        value={owner}
        onChange={setOwner}
        emptyTitle="No one matches"
      />
      <NessieActions
        title="Northwind Trading"
        isPresented={showActions}
        onClose={() => setShowActions(false)}
        items={[
          { title: 'Share link', icon: 'link', onPress: noop },
          { title: 'Export as PDF', icon: 'download', onPress: noop },
        ]}
      />
    </>
  )
}
