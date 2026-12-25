import { useState } from 'react'
import { NessieLink } from '../../actions/NessieButton'
import {
  NessieChoiceRow,
  NessieDataRow,
  NessieListRow,
  NessieRowLayout,
  NessieSelectionMark,
  NessieSwitchRow,
  NessieValueRow,
} from '../../lists/NessieListRow'
import { NessieListSection, NessieSection, NessieSectionHeader } from '../../lists/NessieSection'
import { NessieSwipeRow } from '../../lists/NessieSwipeRow'
import { NessieAvatar, NessiePill } from '../../marks/NessiePill'
import { NessieText } from '../../theme/primitives'
import { Specimen, noop } from '../furniture'
import { NessiePictureGrid, NessiePictureTile } from '../../lists/NessiePictureGrid'

/** A one-pixel picture, so the gallery needs no file. */
const samplePicture =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const days = ['Mon', 'Tue', 'Wed']

export function ListsPage() {
  const [notify, setNotify] = useState(true)
  const [digest, setDigest] = useState(false)
  const [locked, setLocked] = useState(true)
  const [plan, setPlan] = useState('team')
  const [chosen, setChosen] = useState(['Mon', 'Wed'])
  const [expanded, setExpanded] = useState(true)
  return (
    <>
      <Specimen name="NessieSection · grouped" note="Rows on a card. For settings, forms and details." bleeds>
        <NessieSection title="Account" footer="A footer explains what the group does, in a sentence.">
          <NessieListRow
            title="Profile"
            leading={{ kind: 'icon', name: 'person' }}
            accessory={{ kind: 'chevron' }}
            onPress={noop}
          />
          <NessieListRow
            title="Language"
            leading={{ kind: 'icon', name: 'globe' }}
            accessory={{ kind: 'value', text: 'English' }}
            onPress={noop}
          />
          <NessieListRow
            title="Sign out"
            leading={{ kind: 'icon', name: 'signOut', tone: 'danger' }}
            destructive
            onPress={noop}
          />
        </NessieSection>
      </Specimen>
      <Specimen name="NessieSection · plain" note="Rows edge to edge. For a page that is one list." bleeds>
        <NessieSection title="Today" style="plain">
          <NessieListRow
            title="Ana Novak"
            subtitle="Can we move the review to Thursday? I’m out on Wednesday."
            meta="09:41"
            leading={{ kind: 'avatar', avatar: <NessieAvatar name="Ana Novak" /> }}
            isEmphasized
            onPress={noop}
          />
          <NessieListRow
            title="Billing agent"
            subtitle="Three invoices are ready for approval."
            meta="08:12"
            leading={{ kind: 'avatar', avatar: <NessieAvatar name="Billing agent" icon="bot" shape="tile" /> }}
            accessory={{ kind: 'badge', count: 3 }}
            onPress={noop}
          />
        </NessieSection>
      </Specimen>
      <Specimen name="NessieListRow" note="One row for every list: leading mark, two lines, meta, accessory." bleeds>
        <NessieSection style="plain">
          <NessieListRow title="Title only" onPress={noop} />
          <NessieListRow
            title="With a second line"
            subtitle="The second line wraps to two lines and then stops."
            onPress={noop}
          />
          <NessieListRow
            title="Unread"
            subtitle="A dot marks it."
            meta="Mon"
            leading={{ kind: 'dot', tone: 'accent' }}
            isEmphasized
            onPress={noop}
          />
          <NessieListRow
            title="Icon and chevron"
            leading={{ kind: 'icon', name: 'folder' }}
            accessory={{ kind: 'chevron' }}
            onPress={noop}
          />
          <NessieListRow
            title="Status pill"
            leading={{ kind: 'icon', name: 'computer' }}
            accessory={{ kind: 'pill', text: 'Online', tone: 'success' }}
            onPress={noop}
          />
          <NessieListRow title="Chosen" accessory={{ kind: 'check' }} isSelected onPress={noop} />
          <NessieListRow title="Not tappable" subtitle="No action: the row is information." />
          <NessieListRow
            title="With a stage"
            subtitle="Named under the text, in its own colour."
            stageTag={{ name: 'Prospect', stage: { face: 'smilePlus', tone: 'info' } }}
            onPress={noop}
          />
        </NessieSection>
      </Specimen>
      <Specimen
        name="NessieSwipeRow"
        note="Actions behind a row. Every one is also in the row’s menu or its screen."
        bleeds
      >
        <NessieSection style="plain">
          <NessieSwipeRow
            leading={[{ title: 'Read', icon: 'markRead', onPress: noop }]}
            trailing={[{ title: 'Archive', icon: 'archive', tone: 'neutral', onPress: noop }]}
          >
            <NessieListRow title="Swipe me" subtitle="Left for Archive, right for Read." onPress={noop} />
          </NessieSwipeRow>
        </NessieSection>
      </Specimen>
      <Specimen name="NessieSectionHeader" note="With a count, a trailing action, or collapsible." bleeds>
        <NessieSectionHeader title="Members" count={12} trailing={<NessieLink title="Invite" onPress={noop} />} />
        <NessieSectionHeader title="Archived" count={3} isExpanded={expanded} onToggle={setExpanded} />
      </Specimen>
      <Specimen name="NessieValueRow" note="A fact: a label and its value." bleeds>
        <NessieSection style="plain">
          <NessieValueRow label="Customer" value="Brightwater Ltd" />
          <NessieValueRow label="Reference" value="INV-20418" isMonospaced />
          <NessieValueRow label="Status" value="Overdue by 6 days" tone="danger" />
        </NessieSection>
      </Specimen>
      <Specimen
        name="NessieSwitchRow"
        note="Changes at once and saves itself. Says why when it cannot be changed."
        bleeds
      >
        <NessieSection style="plain">
          <NessieSwitchRow
            title="Mentions"
            detail="When someone mentions you."
            icon="notifications"
            value={notify}
            onChange={setNotify}
          />
          <NessieSwitchRow title="Weekly digest" value={digest} onChange={setDigest} isBusy />
          <NessieSwitchRow
            title="Two-step sign-in"
            value={locked}
            onChange={setLocked}
            lockedReason="Required by your organisation."
          />
        </NessieSection>
      </Specimen>
      <Specimen name="NessiePictureGrid · NessiePictureTile" note="Pictures to choose from.">
        <NessiePictureGrid>
          <NessiePictureTile name="Harbour" picture={{ state: 'ready', uri: samplePicture }} isSelected onPress={noop} />
          <NessiePictureTile name="Workshop" picture={{ state: 'loading' }} onPress={noop} />
          <NessiePictureTile name="Old logo" picture={{ state: 'failed' }} onPress={noop} />
        </NessiePictureGrid>
      </Specimen>
      <Specimen name="NessieChoiceRow" note="One of several, or any number of several." bleeds>
        <NessieSection title="One" style="plain">
          <NessieChoiceRow
            title="Personal"
            detail="Only you."
            isSelected={plan === 'personal'}
            onPress={() => setPlan('personal')}
          />
          <NessieChoiceRow
            title="Team"
            detail="Everyone in this team."
            isSelected={plan === 'team'}
            onPress={() => setPlan('team')}
          />
          <NessieChoiceRow
            title="Organisation"
            detail="Every team."
            lockedReason="Only an owner can share this far."
            isSelected={false}
            onPress={() => undefined}
          />
          <NessieChoiceRow
            title="Serif"
            detail="A sample in its own font."
            titleFontFamily="serif"
            isSelected={plan === 'serif'}
            onPress={() => setPlan('serif')}
          />
        </NessieSection>
        <NessieSection title="Several" style="plain">
          {days.map((day) => (
            <NessieChoiceRow
              key={day}
              title={day}
              kind="multiple"
              isSelected={chosen.includes(day)}
              onPress={() => setChosen(chosen.includes(day) ? chosen.filter((item) => item !== day) : [...chosen, day])}
            />
          ))}
        </NessieSection>
      </Specimen>
      <Specimen
        name="NessieRowLayout · NessieSelectionMark"
        note="The bones of a row, for one no other row fits."
        bleeds
      >
        <NessieSection style="plain">
          <NessieRowLayout
            leading={<NessieSelectionMark kind="multiple" isOn={false} isMixed />}
            trailing={<NessiePill text="3 of 8" />}
          >
            <NessieText>Select all</NessieText>
          </NessieRowLayout>
          <NessieRowLayout
            leading={<NessieSelectionMark kind="single" isOn />}
            trailing={<NessieSelectionMark kind="multiple" isOn />}
          >
            <NessieText>Chosen</NessieText>
          </NessieRowLayout>
        </NessieSection>
      </Specimen>
      <Specimen
        name="NessieListSection"
        note="One section of a NessieList that is given children instead of data."
        bleeds
      >
        <NessieListSection title="Pinned">
          <NessieListRow title="Brightwater Ltd" accessory={{ kind: 'chevron' }} onPress={noop} />
          <NessieListRow title="Northwind Trading" accessory={{ kind: 'chevron' }} onPress={noop} />
        </NessieListSection>
      </Specimen>
      <Specimen name="NessieDataRow" note="A record on a phone: what a table row becomes." bleeds>
        <NessieSection style="plain">
          <NessieDataRow
            title="Brightwater Ltd"
            subtitle="INV-20418 · due 12 Dec"
            amount="£4,120.00"
            status="Overdue"
            statusTone="danger"
            onPress={noop}
          />
          <NessieDataRow
            title="Northwind Trading"
            subtitle="INV-20431"
            amount="£980.50"
            status="Paid"
            statusTone="success"
            cells={[
              { label: 'Issued', value: '2 Dec' },
              { label: 'Paid', value: '9 Dec' },
              { label: 'Method', value: 'Bank' },
            ]}
            onPress={noop}
          />
        </NessieSection>
      </Specimen>
    </>
  )
}
