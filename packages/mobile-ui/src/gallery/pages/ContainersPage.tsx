import { useState } from 'react'
import { View } from 'react-native'
import { NessieButton, NessieButtonRow } from '../../actions/NessieButton'
import {
  NessieAttachmentPill,
  NessieCard,
  NessieCardHeader,
  NessieCodeBlock,
  NessieDisclosure,
  NessieInset,
  NessieNotice,
  NessieProgressBar,
  NessieStatGrid,
  NessieStatTile,
  NessieStepList,
  NessieTimelineItem,
} from '../../containers/NessieCard'
import { NessieValueRow } from '../../lists/NessieListRow'
import {
  NessieEmptyState,
  NessieErrorState,
  NessieLoadMore,
  NessiePager,
  NessieSaveStatus,
  NessieSkeleton,
  NessieSpinner,
  NessieToastHost,
} from '../../states/NessieStates'
import type { NessieToast } from '../../states/NessieStates'
import { NessieText } from '../../theme/primitives'
import { DrawnSpecimens } from '../examples/DrawnSpecimens'
import { VectorSpecimens } from '../examples/VectorSpecimens'
import { Frame, FramePlaceholder, Specimen, noop } from '../furniture'
import { MediaSpecimen } from './MediaSpecimens'

export function ContainersPage() {
  const [open, setOpen] = useState(true)
  const [closed, setClosed] = useState(false)
  return (
    <>
      <Specimen
        name="NessieCard · NessieCardHeader · NessieInset"
        note="One self-contained thing. A card never holds a card."
      >
        <NessieCard>
          <NessieCardHeader title="Send the renewal reminder?" eyebrow="Approval" status="Waiting" tone="warning" />
          <NessieText variant="label" color="inkMuted">
            Billing agent wants to email 14 customers whose plans renew this week.
          </NessieText>
          <NessieInset>
            <NessieText variant="label">Hi {'{first name}'}, your plan renews on Friday…</NessieText>
          </NessieInset>
          <NessieButtonRow>
            <NessieButton title="Approve" variant="primary" size="compact" onPress={noop} />
            <NessieButton title="Decline" size="compact" onPress={noop} />
          </NessieButtonRow>
        </NessieCard>
      </Specimen>
      <Specimen name="NessieNotice" note="Something the reader needs to know here, with what to do about it.">
        <NessieNotice message="Your trial ends in 3 days." tone="info" />
        <NessieNotice
          message="Changes are live for everyone in the team."
          title="Published"
          tone="success"
          onDismiss={noop}
        />
        <NessieNotice message="This mailbox has not synced since Tuesday." title="Reconnect needed" tone="warning">
          <NessieButton title="Reconnect" variant="tinted" size="compact" onPress={noop} />
        </NessieNotice>
        <NessieNotice message="We couldn’t reach the payment provider. Nothing was charged." tone="danger">
          <NessieButton title="Try again" size="compact" onPress={noop} />
        </NessieNotice>
        <NessieNotice message="Only owners can change this." tone="neutral" />
      </Specimen>
      <Specimen name="NessieDisclosure" note="Detail most readers skip." bleeds>
        <NessieDisclosure title="Advanced" detail="Timeouts and retries" isExpanded={open} onToggle={setOpen}>
          <NessieValueRow label="Timeout" value="30 s" />
          <NessieValueRow label="Retries" value="3" />
        </NessieDisclosure>
        <NessieDisclosure title="Raw response" isExpanded={closed} onToggle={setClosed}>
          <NessieCodeBlock text="{}" />
        </NessieDisclosure>
      </Specimen>
      <Specimen name="NessieStatTile · NessieStatGrid" note="A number someone acts on. Not decoration.">
        <NessieStatGrid>
          <NessieStatTile label="Open tickets" value="42" caption="6 due today" />
          <NessieStatTile label="Overdue" value="5" caption="Oldest 9 days" tone="danger" />
          <NessieStatTile label="Cash" value="£18.4k" caption="+£2.1k this week" tone="success" />
          <NessieStatTile label="Awaiting approval" value="3" tone="warning" />
        </NessieStatGrid>
      </Specimen>
      <Specimen name="NessieProgressBar" note="Work of known length.">
        <NessieProgressBar value={0.35} label="Importing contacts, 350 of 1,000" />
        <NessieProgressBar value={1} label="Import finished" tone="success" />
        <NessieProgressBar value={0.6} label="Storage almost full" tone="warning" />
      </Specimen>
      <Specimen name="NessieStepList" note="The steps of a setup or a run, each saying where it stands.">
        <NessieStepList
          steps={[
            { title: 'Connect the mailbox', detail: 'ana@brightwater.example', state: 'done' },
            { title: 'Choose who can see it', state: 'current' },
            { title: 'Send a test message', state: 'pending' },
            { title: 'Verify the domain', detail: 'The DNS record was not found.', state: 'failed' },
          ]}
        />
      </Specimen>
      <Specimen name="NessieTimelineItem" note="What happened, newest first or oldest first, never mixed.">
        <View>
          <NessieTimelineItem title="Ana moved this to Review" meta="Today 09:41" tone="accent" />
          <NessieTimelineItem title="Billing agent attached an invoice" meta="Yesterday" tone="neutral">
            <NessieAttachmentPill name="INV-20418.pdf" detail="212 KB" icon="fileText" onPress={noop} />
          </NessieTimelineItem>
          <NessieTimelineItem title="Ticket created" meta="2 Dec" tone="success" isLast />
        </View>
      </Specimen>
      <Specimen name="NessieCodeBlock" note="Text a machine reads: an identifier, a command, a log.">
        <NessieCodeBlock text={'curl -fsS https://api.example.com/health\n{"status":"ok"}'} />
      </Specimen>
      <Specimen name="NessieVectorImage" note="An SVG file: fitted to the column, then opened larger.">
        <VectorSpecimens />
      </Specimen>
      <Specimen name="NessieDrawnPage" note="A page somebody else designed, drawn in its own colours.">
        <DrawnSpecimens />
      </Specimen>
      <Specimen name="NessieAttachmentPill" note="A file: attached, uploading, or removable.">
        <NessieAttachmentPill name="Q4-forecast.xlsx" detail="1.2 MB" icon="fileSpreadsheet" onPress={noop} />
        <NessieAttachmentPill name="site-photo.jpg" detail="Uploading…" icon="fileImage" progress={0.4} />
        <NessieAttachmentPill name="contract.pdf" detail="88 KB" icon="fileText" onRemove={noop} />
      </Specimen>
      <Specimen name="NessieMediaPlayer" note="A voice note, a call or a video that plays where it stands.">
        <MediaSpecimen
          title="Voice message"
          kind="audio"
          start={{ phase: 'ready', isPlaying: true, position: 12, length: 65 }}
        />
        <MediaSpecimen title="Call with Brightwater" kind="audio" start={{ phase: 'loading' }} />
        <MediaSpecimen
          title="Voice message"
          kind="audio"
          start={{ phase: 'failed', message: 'Couldn’t play this recording.' }}
        />
        <MediaSpecimen
          title="site-visit.mp4"
          kind="video"
          start={{ phase: 'ready', position: 48, length: 192, speed: 1.5, isMuted: true }}
        />
        <MediaSpecimen title="walkthrough.mov" kind="video" start={{ phase: 'idle' }} />
      </Specimen>
    </>
  )
}

const archived: NessieToast = { message: 'Ticket archived', actionTitle: 'Undo', duration: 3600 }

export function StatesPage() {
  return (
    <>
      <Specimen name="NessieEmptyState" note="What would be here, and the way to add the first one.">
        <NessieEmptyState
          title="No tickets yet"
          message="Tickets you create or are assigned to appear here."
          icon="inbox"
        >
          <NessieButton title="New ticket" icon="plus" variant="primary" onPress={noop} />
        </NessieEmptyState>
        <NessieEmptyState title="Nothing matches “invoice”" icon="search" />
      </Specimen>
      <Specimen name="NessieErrorState" note="A sentence and a way to try again. Never a code." bleeds>
        <NessieErrorState
          message="We couldn’t load your tickets. Check your connection."
          title="Can’t reach Nessie"
          onRetry={noop}
        />
        <NessieErrorState message="Couldn’t load more." layout="inline" onRetry={noop} />
      </Specimen>
      <Specimen name="NessieSpinner" note="Work of unknown length.">
        <NessieSpinner />
        <NessieSpinner label="Waiting for a reply" />
      </Specimen>
      <Specimen name="NessieSkeleton" note="The shape of what is loading, so nothing moves when it lands." bleeds>
        <NessieSkeleton variant="list" count={3} />
        <NessieSkeleton variant="detail" count={2} />
        <NessieSkeleton variant="cards" count={1} />
      </Specimen>
      <Specimen
        name="NessieLoadMore"
        note="The last row of a list that loads in pages. Nothing loads by scroll."
        bleeds
      >
        <NessieLoadMore state={{ status: 'more' }} onPress={noop} />
        <NessieLoadMore state={{ status: 'more' }} title="Earlier messages" onPress={noop} />
        <NessieLoadMore state={{ status: 'loading' }} onPress={noop} />
        <NessieLoadMore state={{ status: 'failed', message: 'Couldn’t load more.' }} onPress={noop} />
      </Specimen>
      <Specimen name="NessiePager" note="A list read one page at a time.">
        <NessiePager page={1} pageCount={7} hasNext onPrevious={noop} onNext={noop} />
        <NessiePager page={2} pageCount={7} hasNext onPrevious={noop} onNext={noop} />
        <NessiePager page={7} pageCount={7} hasNext={false} onPrevious={noop} onNext={noop} />
        <NessiePager page={3} hasNext onPrevious={noop} onNext={noop} />
      </Specimen>
      <Specimen name="NessieSaveStatus" note="Forms save as they change. This line replaces a Save button.">
        <NessieSaveStatus state="saving" />
        <NessieSaveStatus state="saved" />
        <NessieSaveStatus state="failed" onRetry={noop} />
      </Specimen>
      <Specimen name="NessieToastHost" note="A passing confirmation, with at most one action to take it back." bleeds>
        <Frame height={120}>
          <FramePlaceholder />
          <NessieToastHost toast={archived} onDismiss={noop} />
        </Frame>
      </Specimen>
    </>
  )
}
