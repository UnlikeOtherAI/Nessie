import { useState } from 'react'
import { View } from 'react-native'
import { NessieButton } from '../../actions/NessieButton'
import type { NessieMenuItem } from '../../actions/NessieMenu'
import { NessieAttachmentPill, NessieInset } from '../../containers/NessieCard'
import {
  NessieComposer,
  NessieConversationRow,
  NessieMessageRow,
  NessieReplySummary,
  NessieTranscriptDivider,
} from '../../conversation/NessieMessage'
import type { NessieMessageState, NessieReaction } from '../../conversation/NessieMessage'
import { NessieFormField, NessieSearchField, NessieTextField } from '../../inputs/NessieTextField'
import { NessieChoiceRow } from '../../lists/NessieListRow'
import { NessieSection } from '../../lists/NessieSection'
import { NessieAvatar } from '../../marks/NessiePill'
import { NessieAttachmentPreview } from '../../screens/NessieAttachmentPreview'
import { NessieTopBar } from '../../screens/NessieBars'
import { NessieBottomBar, NessiePageMargin, NessieScreen } from '../../screens/NessieScreen'
import { NessieSelectSheet, NessieSheetScaffold } from '../../screens/NessieSheet'
import { NessieToastHost } from '../../states/NessieStates'
import { NessieText } from '../../theme/primitives'
import { space } from '../../theme/tokens.generated'
import { Frame, FramePlaceholder, Specimen, noop } from '../furniture'
import type { ExampleProps } from '../furniture'
import { RichTextSample } from '../pages/FoundationsPage'
import { proofPages } from './AttachmentExample'
import { wait } from './data'

const overlayPeople = [
  { value: 'ana', title: 'Ana Novak', detail: 'Finance' },
  { value: 'ben', title: 'Ben Okoro', detail: 'Support' },
  { value: 'chen', title: 'Chen Li', detail: 'Sales' },
  { value: 'dana', title: 'Dana Petrova', detail: 'Operations' },
  { value: 'eli', title: 'Eli Stone', detail: 'Engineering' },
  { value: 'fiona', title: 'Fiona Patel', detail: 'Legal' },
  { value: 'gabe', title: 'Gabe Morales', detail: 'Billing' },
  { value: 'hana', title: 'Hana Kovar', detail: 'Accounts' },
  { value: 'ivan', title: 'Ivan Rossi', detail: 'Advisory' },
]

/**
 * Complex chat composition: selectable conversation rows, one canonical message with rich text,
 * attachment, reactions, overflow actions and expandable reply thread, plus sending/failed retry
 * states and a pinned composer with a removable staged attachment.
 */
export function ChatActionsExample(props: ExampleProps) {
  const [selectedChat, setSelectedChat] = useState('finance')
  const [financeDraft, setFinanceDraft] = useState('Approved — please send both split invoices today.')
  const [poDraft, setPoDraft] = useState('Re-uploading PO-7731.pdf now.')
  const [liked, setLiked] = useState(true)
  const [celebrated, setCelebrated] = useState(false)
  const [showThread, setShowThread] = useState(false)
  const [failedState, setFailedState] = useState<NessieMessageState>({
    status: 'failed',
    message: 'Not sent. You’re offline.',
  })
  const [hasAttachment, setHasAttachment] = useState(true)

  const actionsMenu: NessieMenuItem[][] = [
    [
      { title: 'Reply in thread', icon: 'reply', onPress: () => setShowThread((v) => !v) },
      { title: 'Copy text', icon: 'copy', onPress: noop },
      { title: 'Pin message', icon: 'pin', onPress: noop },
    ],
    [{ title: 'Delete message', icon: 'trash', destructive: true, onPress: noop }],
  ]
  const draft = selectedChat === 'finance' ? financeDraft : poDraft

  const toggleReaction = (reaction: NessieReaction) => {
    if (reaction.emoji === '👍') setLiked((v) => !v)
    else if (reaction.emoji === '🎉') setCelebrated((v) => !v)
  }

  const retryFailed = async () => {
    setFailedState({ status: 'sending' })
    await wait(500)
    setFailedState({ status: 'sent' })
  }

  return (
    <NessieScreen
      width="full"
      gap={space.s8}
      topBar={
        <NessieTopBar
          title={selectedChat === 'finance' ? '#finance · Actions' : '#brightwater-po · Actions'}
          leading={{ kind: 'back', onPress: props.onBack }}
          actions={[{ icon: 'search', label: 'Search', onPress: noop }]}
          overflow={actionsMenu}
        />
      }
      bottomBar={
        <NessieBottomBar>
          <NessieComposer
            value={draft}
            onChangeText={(text) => (selectedChat === 'finance' ? setFinanceDraft(text) : setPoDraft(text))}
            placeholder={selectedChat === 'finance' ? 'Reply in #finance' : 'Reply in #brightwater-po'}
            leading={{ icon: 'plusCircle', label: 'Add', onPress: () => setHasAttachment(true) }}
            onSend={noop}
            accessory={
              hasAttachment ? (
                <NessieAttachmentPill
                  name="PO-7731.pdf"
                  detail="64 KB"
                  icon="fileText"
                  onRemove={() => setHasAttachment(false)}
                />
              ) : undefined
            }
          />
        </NessieBottomBar>
      }
    >
      <NessieSection title="Active conversations" style="plain">
        <NessieConversationRow
          title="Daily invoices"
          preview="Drafted both invoices for approval."
          time="09:44"
          unreadCount={3}
          sourceIcon="calendarClock"
          sourceLabel="Schedule"
          isSelected={selectedChat === 'finance'}
          runningLabel="Running"
          unreadLabel="3 unread"
          onPress={() => setSelectedChat('finance')}
        />
        <NessieConversationRow
          title="Brightwater PO"
          preview="Attachment failed to sync."
          time="09:31"
          sourceIcon="checklist"
          sourceLabel="Project"
          isSelected={selectedChat === 'po'}
          failedLabel="Failed"
          onPress={() => setSelectedChat('po')}
        />
      </NessieSection>
      <NessieTranscriptDivider label={selectedChat === 'finance' ? 'Today · #finance' : 'Today · #brightwater-po'} />
      <NessieMessageRow
        author="Billing agent"
        time="09:42"
        avatar={<NessieAvatar name="Billing agent" icon="bot" shape="tile" />}
        tag="Agent"
        note="edited"
        reactions={[
          { emoji: '👍', count: liked ? 2 : 1, isMine: liked },
          { emoji: '🎉', count: celebrated ? 2 : 1, isMine: celebrated },
        ]}
        menu={actionsMenu}
        onReact={toggleReaction}
      >
        <View style={{ gap: space.s6, alignSelf: 'stretch' }}>
          {selectedChat === 'finance' ? (
            <>
              <RichTextSample />
              <NessieAttachmentPill name="INV-20418-split.pdf" detail="120 KB" icon="fileText" onPress={noop} />
            </>
          ) : (
            <NessieText variant="body">PO-7731.pdf timed out during upload; retry or re-attach below.</NessieText>
          )}
          <NessieReplySummary
            title={showThread ? 'Hide 3 replies' : '3 replies'}
            detail="Last reply 4 m ago"
            unread={showThread ? 0 : 2}
            unreadLabel="2 unread"
            names={['Ana Novak', 'Ben Okoro']}
            onPress={() => setShowThread((v) => !v)}
          />
          {showThread ? (
            <NessieInset>
              <NessieText variant="label">Ana Novak: Split 60/40 between UK and CZ cost centres.</NessieText>
            </NessieInset>
          ) : null}
        </View>
      </NessieMessageRow>
      <NessieTranscriptDivider label="Delivery states" mark="unread" />
      <NessieMessageRow
        author="You"
        time="09:45"
        avatar={<NessieAvatar name="Dana Petrova" />}
        text="Sending the purchase order reference now."
        state={{ status: 'sending' }}
      />
      <NessieMessageRow
        author="You"
        time="09:45"
        avatar={<NessieAvatar name="Dana Petrova" />}
        text="Approve both invoices and notify Brightwater."
        state={failedState}
        onRetry={() => void retryFailed()}
      />
    </NessieScreen>
  )
}

/**
 * Concrete open states of complex overlays: form sheet, searchable select sheet (>8 choices),
 * paginated attachment preview and confirmation toast.
 */
export function OverlayStatesExample(props: ExampleProps) {
  const [name, setName] = useState('Northwind Trading')
  const [owner, setOwner] = useState('ana')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [showSelect, setShowSelect] = useState(false)
  const needle = query.trim().toLowerCase()
  const filtered = needle
    ? overlayPeople.filter(
        (person) => person.title.toLowerCase().includes(needle) || person.detail.toLowerCase().includes(needle),
      )
    : overlayPeople

  return (
    <>
      <NessieScreen
        surface="grouped"
        width="full"
        topBar={<NessieTopBar title="Open overlays" leading={{ kind: 'back', onPress: props.onBack }} />}
      >
        <Specimen name="NessieSheetScaffold" note="Open form sheet with Save and Cancel." bleeds>
          <Frame height={210}>
            <NessieSheetScaffold title="Rename client" confirm={{ title: 'Save', onPress: noop }} onClose={noop}>
              <NessiePageMargin>
                <NessieFormField label="Name" isRequired>
                  <NessieTextField placeholder="Client name" value={name} onChangeText={setName} />
                </NessieFormField>
              </NessiePageMargin>
            </NessieSheetScaffold>
          </Frame>
        </Specimen>
        <Specimen name="NessieSelectSheet" note="Searchable picker sheet (9 choices trigger search)." bleeds>
          <Frame height={310}>
            <NessieSheetScaffold title="Owner" scrolls={false} onClose={() => setShowSelect(true)}>
              <View style={{ paddingHorizontal: space.s16, paddingVertical: space.s8 }}>
                <NessieSearchField value={query} onChangeText={setQuery} placeholder="Search people" />
              </View>
              <NessieSection style="plain">
                {filtered.slice(0, 3).map((person) => (
                  <NessieChoiceRow
                    key={person.value}
                    title={person.title}
                    detail={person.detail}
                    isSelected={owner === person.value}
                    onPress={() => setOwner(person.value)}
                  />
                ))}
              </NessieSection>
            </NessieSheetScaffold>
          </Frame>
          <NessiePageMargin>
            <NessieButton title="Open live searchable picker" size="compact" onPress={() => setShowSelect(true)} />
          </NessiePageMargin>
        </Specimen>
        <Specimen name="NessieAttachmentPreview" note={`Paginated attachment preview (page ${page} of 2).`} bleeds>
          <Frame height={230}>
            <NessieAttachmentPreview
              title="Proof.pdf"
              image={{ uri: `data:image/png;base64,${proofPages[page - 1]}` }}
              loadingLabel="Loading…"
              page={page}
              pageCount={proofPages.length}
              onPageChange={setPage}
            />
          </Frame>
        </Specimen>
        <Specimen name="NessieToastHost" note="Visible passing confirmation with Undo." bleeds>
          <Frame height={110}>
            <FramePlaceholder />
            <NessieToastHost
              toast={{ message: 'Client archived', actionTitle: 'Undo', duration: 3600 }}
              onDismiss={noop}
            />
          </Frame>
        </Specimen>
      </NessieScreen>
      <NessieSelectSheet
        title="Owner"
        isPresented={showSelect}
        onClose={() => setShowSelect(false)}
        options={overlayPeople}
        value={owner}
        onChange={(value) => setOwner(value)}
        emptyTitle="No one matches"
      />
    </>
  )
}
