import { useState } from 'react'
import { View } from 'react-native'
import { NessieButton } from '../../actions/NessieButton'
import { NessieMenu, NessieMoreButton } from '../../actions/NessieMenu'
import type { NessieMenuItem } from '../../actions/NessieMenu'
import { NessieAttachmentPill } from '../../containers/NessieCard'
import {
  NessieComposer,
  NessieConversationRow,
  NessieMessageRow,
  NessieReactionChip,
  NessieReplySummary,
  NessieTranscriptDivider,
} from '../../conversation/NessieMessage'
import { NessieFormField, NessieTextField } from '../../inputs/NessieTextField'
import { NessieChoiceRow } from '../../lists/NessieListRow'
import { NessieSection } from '../../lists/NessieSection'
import { NessieAvatar } from '../../marks/NessiePill'
import { NessieAttachmentPreview } from '../../screens/NessieAttachmentPreview'
import { NessieTopBar } from '../../screens/NessieBars'
import { NessieBottomBar, NessiePageMargin, NessieScreen } from '../../screens/NessieScreen'
import { NessieSelectSheet, NessieSheetScaffold } from '../../screens/NessieSheet'
import { NessieToastHost } from '../../states/NessieStates'
import { space } from '../../theme/tokens.generated'
import { Flow, Frame, FramePlaceholder, Specimen, noop } from '../furniture'
import type { ExampleProps } from '../furniture'
import { RichTextSample } from '../pages/FoundationsPage'
import { proofPages } from './AttachmentExample'

const chatActionsMenu: NessieMenuItem[][] = [
  [
    { title: 'Reply in thread', icon: 'reply', onPress: noop },
    { title: 'Copy text', icon: 'copy', onPress: noop },
    { title: 'Pin message', icon: 'pin', onPress: noop },
  ],
  [{ title: 'Delete message', icon: 'trash', destructive: true, onPress: noop }],
]

const overlayPeople = [
  { value: 'ana', title: 'Ana Novak', detail: 'Finance' },
  { value: 'ben', title: 'Ben Okoro', detail: 'Support' },
  { value: 'chen', title: 'Chen Li', detail: 'Sales' },
]

/**
 * Complex chat composition: inbox rows, message actions, reactions, reply threads, attachments,
 * failed retry and a staged composer. Copy parts of this when building Channels, Threads or Clients.
 */
export function ChatActionsExample(props: ExampleProps) {
  const [selectedChat, setSelectedChat] = useState('finance')
  const [draft, setDraft] = useState('Approved — please send both split invoices today.')
  const [reacted, setReacted] = useState(true)

  return (
    <NessieScreen
      width="full"
      topBar={
        <NessieTopBar
          title="Chat actions"
          subtitle="#finance · 3 unread"
          leading={{ kind: 'back', onPress: props.onBack }}
          actions={[{ icon: 'search', label: 'Search', onPress: noop }]}
          overflow={chatActionsMenu}
        />
      }
      bottomBar={
        <NessieBottomBar>
          <NessieComposer
            value={draft}
            onChangeText={setDraft}
            placeholder="Reply in #finance"
            leading={{ icon: 'plusCircle', label: 'Add', onPress: noop }}
            onSend={noop}
            accessory={<NessieAttachmentPill name="PO-7731.pdf" detail="64 KB" icon="fileText" onRemove={noop} />}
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
      <NessieTranscriptDivider label="Today · #finance" />
      <NessieMessageRow
        author="Billing agent"
        time="09:42"
        avatar={<NessieAvatar name="Billing agent" icon="bot" shape="tile" />}
        tag="Agent"
        note="edited"
        reactions={[
          { emoji: '👍', count: reacted ? 2 : 1, isMine: reacted },
          { emoji: '🎉', count: 1 },
        ]}
        menu={chatActionsMenu}
        onReact={() => setReacted((value) => !value)}
      >
        <View style={{ gap: space.s8, alignSelf: 'stretch' }}>
          <RichTextSample />
          <NessieAttachmentPill name="INV-20418-split.pdf" detail="120 KB" icon="fileText" onPress={noop} />
          <Flow>
            <NessieReactionChip
              reaction={{ emoji: '👍', count: reacted ? 2 : 1, isMine: reacted }}
              onPress={() => setReacted((value) => !value)}
            />
            <NessieMenu sections={chatActionsMenu} label="Message actions">
              <NessieButton title="Message actions" icon="chevronDown" size="compact" onPress={noop} />
            </NessieMenu>
            <NessieMoreButton sections={chatActionsMenu} />
          </Flow>
          <NessieReplySummary
            title="3 replies"
            detail="Last reply 4 m ago"
            unread={2}
            unreadLabel="2 unread"
            names={['Ana Novak', 'Ben Okoro']}
            onPress={noop}
          />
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
        state={{ status: 'failed', message: 'Not sent. You’re offline.' }}
        onRetry={noop}
      />
    </NessieScreen>
  )
}

/**
 * Concrete open states of every complex overlay: form sheet, searchable select sheet, paginated
 * attachment preview and confirmation toast.
 */
export function OverlayStatesExample(props: ExampleProps) {
  const [name, setName] = useState('Northwind Trading')
  const [owner, setOwner] = useState('ana')
  const [showSelect, setShowSelect] = useState(false)

  return (
    <>
      <NessieScreen
        surface="grouped"
        width="full"
        topBar={<NessieTopBar title="Open overlays" leading={{ kind: 'back', onPress: props.onBack }} />}
      >
        <Specimen name="NessieSheetScaffold" note="Open form sheet with Save and Cancel." bleeds>
          <Frame height={220}>
            <NessieSheetScaffold title="Rename client" confirm={{ title: 'Save', onPress: noop }} onClose={noop}>
              <NessiePageMargin>
                <NessieFormField label="Name" isRequired>
                  <NessieTextField placeholder="Client name" value={name} onChangeText={setName} />
                </NessieFormField>
              </NessiePageMargin>
            </NessieSheetScaffold>
          </Frame>
        </Specimen>
        <Specimen name="NessieSelectSheet" note="Open picker sheet with active selection." bleeds>
          <Frame height={270}>
            <NessieSheetScaffold title="Owner" scrolls={false} onClose={noop}>
              <NessieSection style="plain">
                {overlayPeople.map((person) => (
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
        </Specimen>
        <Specimen name="NessieAttachmentPreview" note="Open attachment preview with PDF pagination." bleeds>
          <Frame height={240}>
            <NessieAttachmentPreview
              title="Proof.pdf"
              image={{ uri: `data:image/png;base64,${proofPages[0]}` }}
              loadingLabel="Loading…"
              page={1}
              pageCount={proofPages.length}
              onPageChange={noop}
            />
          </Frame>
        </Specimen>
        <Specimen name="NessieToastHost" note="Visible passing confirmation with Undo." bleeds>
          <Frame height={110}>
            <FramePlaceholder />
            <NessieToastHost toast={{ message: 'Client archived', actionTitle: 'Undo', duration: 3600 }} onDismiss={noop} />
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
