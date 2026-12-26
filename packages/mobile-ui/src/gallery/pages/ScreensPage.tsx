import { useState } from 'react'
import { View } from 'react-native'
import { NessieButton, NessieButtonRow } from '../../actions/NessieButton'
import type { NessieMenuItem } from '../../actions/NessieMenu'
import { NessieAttachmentPill } from '../../containers/NessieCard'
import { NessieBubble } from '../../conversation/NessieBubble'
import {
  NessieComposer,
  NessieConversationRow,
  NessieMessageRow,
  NessieReactionChip,
  NessieReplySummary,
  NessieTranscriptDivider,
} from '../../conversation/NessieMessage'
import { NessieFormField, NessieTextField } from '../../inputs/NessieTextField'
import { NessieChoiceRow, NessieValueRow } from '../../lists/NessieListRow'
import { NessieSection } from '../../lists/NessieSection'
import { NessieAvatar } from '../../marks/NessiePill'
import { NessieTabBar, NessieTopBar } from '../../screens/NessieBars'
import { NessieBottomBar, NessiePageHeader, NessiePageMargin } from '../../screens/NessieScreen'
import { NessieSheetScaffold } from '../../screens/NessieSheet'
import { NessieText } from '../../theme/primitives'
import { space } from '../../theme/tokens.generated'
import { Flow, Frame, FramePlaceholder, NoInsets, Specimen, noop } from '../furniture'
import { AttachmentExample } from '../examples/AttachmentExample'
import { EmailCanvasExample, EmailThumbnailExample } from '../examples/EmailCanvasExample'

const people = [
  { value: 'ana', title: 'Ana Novak', detail: 'Finance' },
  { value: 'ben', title: 'Ben Okoro', detail: 'Support' },
  { value: 'chen', title: 'Chen Li', detail: 'Sales' },
]

const overflow: NessieMenuItem[][] = [
  [{ title: 'Mark all read', icon: 'markRead', onPress: noop }],
  [{ title: 'Archive', icon: 'archive', onPress: noop }],
]

export function ScreensPage() {
  const [tab, setTab] = useState('inbox')
  const [owner, setOwner] = useState('ana')
  const [name, setName] = useState('Northwind Trading')
  return (
    <>
      <Specimen name="NessieTopBar" note="Where you are, the way back, two actions, More, and Send." bleeds>
        <NoInsets>
          <NessieTopBar
            title="Inbox"
            leading={{ kind: 'menu', onPress: noop }}
            actions={[{ icon: 'search', label: 'Search', onPress: noop }]}
          />
          <NessieTopBar
            title="Brightwater Ltd"
            subtitle="INV-20418"
            leading={{ kind: 'back', onPress: noop }}
            actions={[
              { icon: 'share', label: 'Share', onPress: noop },
              { icon: 'pencil', label: 'Edit', onPress: noop },
            ]}
            overflow={overflow}
          />
          <NessieTopBar title="New ticket" leading={{ kind: 'close', onPress: noop }} />
          <NessieTopBar
            title="Ana Novak"
            leading={{ kind: 'back', onPress: noop }}
            overflow={overflow}
            primary={{ icon: 'paperPlane', label: 'Send', onPress: noop }}
          />
          <NessieTopBar
            title="Notifications"
            actions={[{ icon: 'notifications', label: 'Alerts', badge: 4, onPress: noop }]}
          />
        </NoInsets>
      </Specimen>
      <Specimen name="NessiePageHeader" note="The heading of a page inside its scroll." bleeds>
        <NessiePageHeader
          title="Invoices"
          subtitle="Everything you have sent this year."
          eyebrow="Finance"
          trailing={<NessieButton title="New" icon="plus" variant="primary" size="compact" onPress={noop} />}
        />
      </Specimen>
      <Specimen name="NessieTabBar" note="Three to five destinations. Never an action." bleeds>
        <NoInsets>
          <NessieTabBar
            value={tab}
            onChange={setTab}
            items={[
              { value: 'inbox', title: 'Inbox', icon: 'inbox', badge: 3 },
              { value: 'channels', title: 'Channels', icon: 'channel' },
              { value: 'work', title: 'Work', icon: 'checklist' },
              { value: 'clients', title: 'Clients', icon: 'contacts' },
              { value: 'more', title: 'More', icon: 'more' },
            ]}
          />
        </NoInsets>
      </Specimen>
      <Specimen name="NessieBottomBar" note="The actions that finish a screen, pinned above the bottom edge." bleeds>
        <Frame height={150}>
          <FramePlaceholder />
          <NessieBottomBar>
            <NessieButtonRow>
              <NessieButton title="Send invoice" variant="primary" fullWidth onPress={noop} />
              <NessieButton title="Save draft" fullWidth onPress={noop} />
            </NessieButtonRow>
          </NessieBottomBar>
        </Frame>
      </Specimen>
      <Specimen
        name="NessieSheetScaffold · NessieSheet"
        note="A short task that returns here. Close, or Cancel and one action."
        bleeds
      >
        <Frame height={230}>
          <NessieSheetScaffold title="Ticket details" subtitle="Read only" onClose={noop}>
            <NessieSection style="plain">
              <NessieValueRow label="Owner" value="Ana Novak" />
              <NessieValueRow label="Created" value="2 Dec" />
            </NessieSection>
          </NessieSheetScaffold>
        </Frame>
        <Frame height={230}>
          <NessieSheetScaffold title="Rename client" confirm={{ title: 'Save', onPress: noop }} onClose={noop}>
            <NessiePageMargin>
              <NessieFormField label="Name" isRequired>
                <NessieTextField placeholder="Client name" value={name} onChangeText={setName} />
              </NessieFormField>
            </NessiePageMargin>
          </NessieSheetScaffold>
        </Frame>
      </Specimen>
      <Specimen name="NessieAttachmentPreview" note="The full image or active PDF page." bleeds>
        <Frame height={230}>
          <AttachmentExample />
        </Frame>
      </Specimen>
      <Specimen name="NessieEmailCanvas" note="An email in its own colours, phone or wide. Tap a block to change it; hold it to drag." bleeds>
        <EmailCanvasExample />
      </Specimen>
      <Specimen name="NessieEmailThumbnail" note="A small drawing of an email for a list or a chooser.">
        <EmailThumbnailExample />
      </Specimen>
      <Specimen name="NessieSelectSheet" note="Picks from a long list, with search past eight choices." bleeds>
        <Frame height={280}>
          <NessieSheetScaffold title="Owner" scrolls={false} onClose={noop}>
            <NessieSection style="plain">
              {people.map((person) => (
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
      <Specimen
        name="nessieConfirm · NessieActions"
        note="The system’s dialog and a short sheet of rows. See the “Sheets and dialogs” example."
      >
        <NessieText variant="label" color="inkMuted">
          Confirm names the act (“Delete ticket”), never “OK”.
        </NessieText>
      </Specimen>
    </>
  )
}

const messageMenu: NessieMenuItem[][] = [
  [
    { title: 'Reply in thread', icon: 'reply', onPress: noop },
    { title: 'Copy text', icon: 'copy', onPress: noop },
  ],
]

export function ConversationPage() {
  const [selection, setSelection] = useState('invoices')
  const [draft, setDraft] = useState('')
  const [reply, setReply] = useState('On it. I’ll send the split invoice today.')
  return (
    <>
      <Specimen name="NessieConversationRow" note="Select a conversation to highlight it." bleeds>
        <NessieSection style="plain">
          <NessieConversationRow
            title="Daily invoices"
            preview="Checking payments"
            time="09:44"
            unreadCount={124}
            sourceIcon="calendarClock"
            sourceLabel="Schedule"
            isSelected={selection === 'invoices'}
            runningLabel="Running"
            unreadLabel="124 unread"
            onPress={() => setSelection('invoices')}
          />
          <NessieConversationRow
            title="Brightwater"
            preview="Couldn’t open the attachment."
            time="09:31"
            sourceIcon="checklist"
            sourceLabel="Project"
            isSelected={selection === 'project'}
            failedLabel="Failed"
            onPress={() => setSelection('project')}
          />
          <NessieConversationRow
            title="Purchase order"
            preview="I’ve attached it to the ticket."
            time="Mon"
            isSelected={selection === 'order'}
            onPress={() => setSelection('order')}
          />
        </NessieSection>
      </Specimen>
      <Specimen name="NessieTranscriptDivider" bleeds>
        <NessieTranscriptDivider label="Yesterday" />
        <NessieTranscriptDivider label="New messages" mark="unread" />
      </Specimen>
      <Specimen name="NessieMessageRow" note="Who, when, what. The body is the caller’s; the rest never varies." bleeds>
        <NessieMessageRow
          author="Ana Novak"
          time="09:41"
          avatar={<NessieAvatar name="Ana Novak" />}
          text="Can we split the Brightwater invoice across two cost centres?"
          onAuthor={noop}
          menu={messageMenu}
        />
        <NessieMessageRow
          author="Billing agent"
          time="09:42"
          avatar={<NessieAvatar name="Billing agent" icon="bot" shape="tile" />}
          text="Yes. I’ve drafted both invoices; they need your approval before I send them."
          tag="Agent"
          note="edited"
          reactions={[
            { emoji: '👍', count: 2, isMine: true },
            { emoji: '🎉', count: 1 },
          ]}
          menu={messageMenu}
        />
        <NessieMessageRow author="Ben Okoro" time="09:44" avatar={<NessieAvatar name="Ben Okoro" />} isHighlighted>
          <View style={{ gap: space.s8, alignSelf: 'stretch' }}>
            <NessieText variant="body">Here is the purchase order.</NessieText>
            <NessieAttachmentPill name="PO-7731.pdf" detail="64 KB" icon="fileText" onPress={noop} />
          </View>
        </NessieMessageRow>
        <NessieMessageRow
          author="You"
          time="09:45"
          avatar={<NessieAvatar name="Dana Petrova" />}
          text="Thanks both."
          state={{ status: 'sending' }}
        />
        <NessieMessageRow
          author="You"
          time="09:45"
          avatar={<NessieAvatar name="Dana Petrova" />}
          text="Approve them, please."
          state={{ status: 'failed', message: 'Not sent. You’re offline.' }}
          onRetry={noop}
        />
      </Specimen>
      <Specimen name="NessieBubble" note="What a message says, where two or three talk rather than a team.">
        <View style={{ gap: space.s8, alignSelf: 'stretch' }}>
          <NessieBubble isMine={false}>
            <NessieText variant="body">Swimming starts at four on Thursday.</NessieText>
          </NessieBubble>
          <NessieBubble isMine>
            <NessieText variant="body">I’ll take them.</NessieText>
          </NessieBubble>
        </View>
      </Specimen>
      <Specimen name="NessieReactionChip">
        <Flow>
          <NessieReactionChip reaction={{ emoji: '👍', count: 4, isMine: true }} onPress={noop} />
          <NessieReactionChip reaction={{ emoji: '❤️', count: 1 }} isDisabled onPress={noop} />
        </Flow>
      </Specimen>
      <Specimen name="NessieReplySummary" note="Opens the replies to a message.">
        <NessieReplySummary
          title="3 replies"
          detail="Last reply 2 h ago"
          unread={2}
          unreadLabel="2 unread"
          names={['Ana Novak', 'Ben Okoro']}
          onPress={noop}
        />
        <NessieReplySummary title="1 reply" onPress={noop} />
      </Specimen>
      <Specimen name="NessieComposer" note="Pinned with NessieBottomBar. One action before the field, Send after it.">
        <NessieComposer
          value={draft}
          onChangeText={setDraft}
          placeholder="Message #finance"
          leading={{ icon: 'plusCircle', label: 'Add', onPress: noop }}
          trailing={{ icon: 'microphone', label: 'Dictate', onPress: noop }}
          onSend={noop}
        />
        <NessieComposer
          value={reply}
          onChangeText={setReply}
          placeholder="Message #finance"
          leading={{ icon: 'plusCircle', label: 'Add', onPress: noop }}
          onSend={noop}
          accessory={<NessieAttachmentPill name="split-invoice.pdf" detail="120 KB" icon="fileText" onRemove={noop} />}
        />
        <NessieComposer value={reply} onChangeText={setReply} placeholder="Message #finance" isBusy onSend={noop} />
      </Specimen>
    </>
  )
}
