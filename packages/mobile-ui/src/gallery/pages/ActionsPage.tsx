import { useState } from 'react'
import { View } from 'react-native'
import { NessieButton, NessieButtonRow, NessieFAB, NessieIconButton, NessieLink } from '../../actions/NessieButton'
import { NessieMenu, NessieMoreButton } from '../../actions/NessieMenu'
import type { NessieMenuItem } from '../../actions/NessieMenu'
import {
  NessieAvatar,
  NessieAvatarStack,
  NessieBadge,
  NessieChip,
  NessieChipStrip,
  NessieDot,
  NessiePill,
} from '../../marks/NessiePill'
import { NessieDivider, NessieIcon, NessieText } from '../../theme/primitives'
import { nessieTones } from '../../theme/theme'
import { size, space } from '../../theme/tokens.generated'
import { Flow, Specimen, noop } from '../furniture'
import { BrandMarkSample, StageMarkSample } from './MarkSamples'

const menu: NessieMenuItem[][] = [
  [
    { title: 'Rename', icon: 'pencil', onPress: noop },
    { title: 'Share', icon: 'share', onPress: noop },
  ],
  [{ title: 'Delete', icon: 'trash', destructive: true, onPress: noop }],
]

const capitalized = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1)

export function ActionsPage() {
  return (
    <>
      <Specimen name="NessieButton" note="primary: the one action a screen is for. One per screen or sheet.">
        <Flow>
          <NessieButton title="Primary" variant="primary" onPress={noop} />
          <NessieButton title="Secondary" onPress={noop} />
          <NessieButton title="Tinted" variant="tinted" onPress={noop} />
          <NessieButton title="Plain" variant="plain" onPress={noop} />
        </Flow>
        <Flow>
          <NessieButton title="Compact" variant="primary" size="compact" onPress={noop} />
          <NessieButton title="Compact" size="compact" onPress={noop} />
          <NessieButton title="Compact" variant="tinted" size="compact" onPress={noop} />
          <NessieButton title="Compact" variant="plain" size="compact" onPress={noop} />
        </Flow>
        <Flow>
          <NessieButton title="Add ticket" icon="plus" variant="primary" onPress={noop} />
          <NessieButton title="Saving" variant="primary" isLoading onPress={noop} />
          <NessieButton title="Disabled" variant="primary" disabled onPress={noop} />
          <NessieButton title="Disabled" disabled onPress={noop} />
        </Flow>
        <Flow>
          <NessieButton title="Delete" variant="primary" destructive onPress={noop} />
          <NessieButton title="Delete" destructive onPress={noop} />
          <NessieButton title="Remove" variant="tinted" destructive onPress={noop} />
          <NessieButton title="Remove" variant="plain" destructive onPress={noop} />
        </Flow>
        <NessieButton title="Full width" variant="primary" fullWidth onPress={noop} />
      </Specimen>
      <Specimen name="NessieButtonRow" note="The action that goes ahead first. Wraps when it does not fit.">
        <NessieButtonRow>
          <NessieButton title="Approve" variant="primary" onPress={noop} />
          <NessieButton title="Ask for changes" onPress={noop} />
          <NessieButton title="Decline" variant="plain" destructive onPress={noop} />
        </NessieButtonRow>
      </Specimen>
      <Specimen name="NessieLink" note="A text action inside running content.">
        <Flow>
          <NessieLink title="Show all" onPress={noop} />
          <NessieLink title="Open in browser" icon="externalLink" onPress={noop} />
          <NessieLink title="Remove access" destructive onPress={noop} />
        </Flow>
      </Specimen>
      <Specimen name="NessieIconButton" note="Always has a spoken label and a full touch target.">
        <Flow>
          <NessieIconButton icon="search" label="Search" onPress={noop} />
          <NessieIconButton icon="notifications" label="Notifications" badge={3} onPress={noop} />
          <NessieIconButton icon="plus" label="Add" variant="tinted" onPress={noop} />
          <NessieIconButton icon="send" label="Send" variant="filled" onPress={noop} />
          <NessieIconButton icon="close" label="Close" variant="tinted" size="compact" onPress={noop} />
          <NessieIconButton icon="filter" label="Filter" disabled onPress={noop} />
        </Flow>
      </Specimen>
      <Specimen name="NessieFAB" note="The floating action of a list. One per screen, bottom trailing.">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s16, paddingVertical: space.s8 }}>
          <NessieFAB icon="pencil" label="New message" onPress={noop} />
          <NessieFAB icon="plus" label="New ticket" title="New ticket" onPress={noop} />
        </View>
      </Specimen>
      <Specimen name="NessieMenu · NessieMoreButton" note="A popup menu. Destructive items last, in their own section.">
        <Flow>
          <NessieMenu sections={menu} label="Actions">
            <MenuTrigger />
          </NessieMenu>
          <NessieMoreButton sections={menu} />
        </Flow>
      </Specimen>
    </>
  )
}

/** What a `NessieMenu` opens from can be anything; this one looks like a secondary button. */
function MenuTrigger() {
  return (
    <View
      style={{
        minHeight: size.controlRegular,
        paddingHorizontal: space.s16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.s8,
      }}
    >
      <NessieText variant="bodyStrong">Actions</NessieText>
      <NessieIcon name="chevronDown" size="sm" />
    </View>
  )
}

export function MarksPage() {
  const [filter, setFilter] = useState('open')
  return (
    <>
      <Specimen
        name="NessiePill"
        note="A status in a word. The tone carries the meaning; a screen never picks the colour."
      >
        <Flow>
          {nessieTones.map((tone) => (
            <NessiePill key={tone} text={capitalized(tone)} tone={tone} />
          ))}
        </Flow>
        <Flow>
          <NessiePill text="Running" tone="info" icon="loader" />
          <NessiePill text="Done" tone="success" icon="check" />
          <NessiePill text="Agent" outlined />
          <NessiePill text="Overdue" tone="danger" outlined />
        </Flow>
      </Specimen>
      <Specimen name="NessieBrandMark" note="A service's, network's or maker's own mark, drawn by name.">
        <BrandMarkSample />
      </Specimen>
      <Specimen name="NessieStageMark" note="A stage's face or icon in its own colour, alone, in a pill and as people.">
        <StageMarkSample />
      </Specimen>
      <Specimen name="NessieBadge · NessieDot" note="A count, or the fact that there is something.">
        <Flow>
          <NessieBadge count={3} />
          <NessieBadge count={42} tone="danger" />
          <NessieBadge count={120} />
          <NessieBadge count={7} tone="neutral" />
          <NessieDot tone="accent" label="Unread" />
          <NessieDot tone="success" label="Online" />
          <NessieDot tone="warning" label="Away" />
          <NessieDot tone="danger" label="Failed" />
        </Flow>
      </Specimen>
      <Specimen name="NessieChip · NessieChipStrip" note="Filters above a list; tokens in a field." bleeds>
        <NessieChipStrip>
          <NessieChip title="Open" isSelected={filter === 'open'} count={12} onPress={() => setFilter('open')} />
          <NessieChip title="Mine" icon="person" isSelected={filter === 'mine'} onPress={() => setFilter('mine')} />
          <NessieChip
            title="Waiting"
            isSelected={filter === 'waiting'}
            count={4}
            onPress={() => setFilter('waiting')}
          />
          <NessieChip title="Closed" isSelected={filter === 'closed'} onPress={() => setFilter('closed')} />
        </NessieChipStrip>
        <NessieChipStrip>
          <NessieChip title="ana@example.com" onRemove={noop} />
          <NessieChip title="Design" icon="folder" onRemove={noop} />
          <NessieChip title="Read only" />
        </NessieChipStrip>
      </Specimen>
      <Specimen name="NessieAvatar" note="Initials and a colour from the name until a picture arrives.">
        <Flow>
          <NessieAvatar name="Ana Novak" size="xs" />
          <NessieAvatar name="Ben Okoro" size="sm" />
          <NessieAvatar name="Chen Li" size="md" presence="online" />
          <NessieAvatar name="Dana Petrova" size="lg" presence="away" />
          <NessieAvatar name="Eli Stone" size="xl" presence="unavailable" />
        </Flow>
        <Flow>
          <NessieAvatar name="Research agent" icon="bot" size="lg" shape="tile" />
          <NessieAvatar name="Billing" icon="folder" size="lg" shape="tile" />
          <NessieAvatar name="Nessie" size="lg" shape="tile" presence="offline" />
        </Flow>
      </Specimen>
      <Specimen name="NessieAvatarStack">
        <NessieAvatarStack names={['Ana Novak', 'Ben Okoro', 'Chen Li', 'Dana Petrova', 'Eli Stone']} limit={3} />
      </Specimen>
      <Specimen name="NessieDivider" bleeds>
        <View style={{ gap: space.s12, paddingVertical: space.s4 }}>
          <NessieDivider />
          <NessieDivider inset={size.avatarMd + space.s16 + space.s12} />
        </View>
      </Specimen>
    </>
  )
}
