import { useState } from 'react'
import { View } from 'react-native'
import { NessieButton, NessieButtonRow } from '../../actions/NessieButton'
import { NessieProgressBar, NessieStepList } from '../../containers/NessieCard'
import { NessieRichTextEditor } from '../../inputs/NessieRichTextEditor'
import { richTextExampleLabels } from '../pages/InputsPage'
import { NessieDateField } from '../../inputs/NessieDateField'
import { NessieSelect } from '../../inputs/NessieSelect'
import { NessieFormField, NessieTextField } from '../../inputs/NessieTextField'
import { NessieChoiceRow, NessieListRow, NessieSwitchRow } from '../../lists/NessieListRow'
import { NessieSection, NessieSectionHeader } from '../../lists/NessieSection'
import { NessieTopBar } from '../../screens/NessieBars'
import { NessieBottomBar, NessiePageHeader, NessiePageMargin, NessieScreen } from '../../screens/NessieScreen'
import { nessieConfirm } from '../../screens/NessieSheet'
import { NessieSaveStatus } from '../../states/NessieStates'
import type { NessieSaveState } from '../../states/NessieStates'
import { space } from '../../theme/tokens.generated'
import { noop } from '../furniture'
import type { ExampleProps } from '../furniture'
import { owners, wait } from './data'

/**
 * Making something new. Copy this for any create screen.
 *
 * Structure: a `NessieScreen`; each input in a `NessieFormField` that carries its label, help and
 * error; required fields first; one primary action in a `NessieBottomBar`, busy while it is sent.
 * An error is said under the field it belongs to, in a sentence. A form that edits something that
 * already exists saves as it changes instead: see `SettingsExample`.
 */
export function FormExample(props: ExampleProps) {
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [priority, setPriority] = useState<string | null>('normal')
  const [owner, setOwner] = useState<string | null>(null)
  const [due, setDue] = useState(() => new Date(1_797_000_000_000))
  const [hasDue, setHasDue] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [sending, setSending] = useState(false)
  const titleError = attempted && title === '' ? 'Give the ticket a title.' : null

  const send = () => {
    setAttempted(true)
    if (title !== '') setSending(true)
  }

  return (
    <NessieScreen
      topBar={<NessieTopBar title="New ticket" leading={{ kind: 'close', onPress: props.onBack }} />}
      bottomBar={
        <NessieBottomBar>
          <NessieButton title="Create ticket" variant="primary" fullWidth isLoading={sending} onPress={send} />
        </NessieBottomBar>
      }
    >
      <NessiePageMargin>
        <View style={{ gap: space.s16 }}>
          <NessieFormField label="Title" isRequired error={titleError}>
            <NessieTextField
              placeholder="What needs doing?"
              value={title}
              onChangeText={setTitle}
              hasError={titleError !== null}
            />
          </NessieFormField>
          <NessieRichTextEditor
            label="Details" value={details} onChangeText={setDetails} labels={richTextExampleLabels}
          />
          <NessieFormField label="Priority">
            <NessieSelect
              placeholder="Priority"
              value={priority}
              onChange={setPriority}
              options={[
                { value: 'low', title: 'Low' },
                { value: 'normal', title: 'Normal' },
                { value: 'high', title: 'High' },
              ]}
            />
          </NessieFormField>
          <NessieFormField label="Owner" help="Leave empty to decide later.">
            <NessieSelect
              placeholder="Choose an owner"
              value={owner}
              onChange={setOwner}
              options={owners.map((name) => ({ value: name, title: name }))}
            />
          </NessieFormField>
        </View>
      </NessiePageMargin>
      <NessieSection>
        <NessieSwitchRow title="Set a due date" value={hasDue} onChange={setHasDue} />
        {hasDue ? (
          <NessiePageMargin>
            <NessieDateField label="Due" value={due} onChange={setDue} />
          </NessiePageMargin>
        ) : null}
      </NessieSection>
    </NessieScreen>
  )
}

/**
 * Settings that already exist. Copy this for any screen that changes saved values.
 *
 * Structure: a grouped `NessieScreen`; `NessieSection`s with a title and a footer that says what the
 * group does; each change saves at once and `NessieSaveStatus` says so, so there is no Save button;
 * a control that cannot be changed says why; the destructive action sits alone in the last section
 * and asks first with `nessieConfirm`.
 */
export function SettingsExample(props: ExampleProps) {
  const [mentions, setMentions] = useState(true)
  const [digest, setDigest] = useState(false)
  const [quiet, setQuiet] = useState('evenings')
  const [language, setLanguage] = useState<string | null>('en')
  const [save, setSave] = useState<NessieSaveState>('saved')

  /** Wraps a setter so the change is saved the moment it is made. */
  function saving<Value>(set: (value: Value) => void): (value: Value) => void {
    return (value) => {
      set(value)
      setSave('saving')
      void wait(500).then(() => setSave('saved'))
    }
  }

  const confirmLeave = () =>
    nessieConfirm({
      title: 'Leave Brightwater?',
      message: 'An owner has to invite you back.',
      confirmTitle: 'Leave team',
      cancelTitle: 'Stay',
      onConfirm: noop,
    })

  return (
    <NessieScreen
      surface="grouped"
      topBar={<NessieTopBar title="Settings" leading={{ kind: 'back', onPress: props.onBack }} />}
    >
      <NessiePageMargin>
        <NessieSaveStatus state={save} />
      </NessiePageMargin>
      <NessieSection title="Notifications" footer="Sent to this phone. Email follows your account settings.">
        <NessieSwitchRow
          title="Mentions"
          detail="When someone mentions you."
          icon="notifications"
          value={mentions}
          onChange={saving(setMentions)}
        />
        <NessieSwitchRow title="Weekly digest" icon="mail" value={digest} onChange={saving(setDigest)} />
        <NessieSwitchRow
          title="Security alerts"
          icon="shieldCheck"
          value
          onChange={noop}
          lockedReason="Required by your organisation."
        />
      </NessieSection>
      <NessieSection title="Quiet hours">
        <NessieChoiceRow title="Never" isSelected={quiet === 'never'} onPress={() => saving(setQuiet)('never')} />
        <NessieChoiceRow
          title="Evenings"
          detail="18:00 to 08:00"
          isSelected={quiet === 'evenings'}
          onPress={() => saving(setQuiet)('evenings')}
        />
        <NessieChoiceRow
          title="Weekends too"
          isSelected={quiet === 'weekends'}
          onPress={() => saving(setQuiet)('weekends')}
        />
      </NessieSection>
      <NessieSection title="Language">
        <View style={{ padding: space.s8 }}>
          <NessieSelect
            placeholder="Language"
            value={language}
            onChange={saving(setLanguage)}
            options={[
              { value: 'en', title: 'English' },
              { value: 'cs', title: 'Čeština' },
              { value: 'de', title: 'Deutsch' },
            ]}
          />
        </View>
      </NessieSection>
      <NessieSection footer="You lose access to this team’s channels and documents.">
        <NessieListRow
          title="Leave team"
          leading={{ kind: 'icon', name: 'signOut', tone: 'danger' }}
          destructive
          onPress={confirmLeave}
        />
      </NessieSection>
    </NessieScreen>
  )
}

/**
 * One step of a setup. Copy this for onboarding, connecting an account, pairing a device.
 *
 * Structure: a `NessieScreen` with one decision; a `NessieProgressBar` saying how far along;
 * the choice as `NessieChoiceRow`s; a `NessieStepList` only where the flow reports work it is
 * doing; Continue and Back in a `NessieBottomBar`. Leaving is always possible from the top bar.
 */
export function SetupExample(props: ExampleProps) {
  const [visibility, setVisibility] = useState('team')
  return (
    <NessieScreen
      surface="grouped"
      topBar={<NessieTopBar title="Connect a mailbox" leading={{ kind: 'close', onPress: props.onBack }} />}
      bottomBar={
        <NessieBottomBar>
          <NessieButtonRow>
            <NessieButton title="Continue" variant="primary" fullWidth onPress={noop} />
            <NessieButton title="Back" fullWidth onPress={props.onBack} />
          </NessieButtonRow>
        </NessieBottomBar>
      }
    >
      <NessiePageMargin>
        <NessieProgressBar value={0.5} label="Step 2 of 4" />
      </NessiePageMargin>
      <NessiePageHeader title="Who can see this mailbox?" subtitle="You can change this later in Settings." />
      <NessieSection>
        <NessieChoiceRow
          title="Only me"
          detail="Mail stays private to you."
          isSelected={visibility === 'me'}
          onPress={() => setVisibility('me')}
        />
        <NessieChoiceRow
          title="My team"
          detail="Everyone in Finance can read and reply."
          isSelected={visibility === 'team'}
          onPress={() => setVisibility('team')}
        />
        <NessieChoiceRow
          title="Chosen people"
          detail="Pick them on the next step."
          isSelected={visibility === 'some'}
          onPress={() => setVisibility('some')}
        />
      </NessieSection>
      <NessieSectionHeader title="Progress" />
      <NessiePageMargin>
        <NessieStepList
          steps={[
            { title: 'Connect the mailbox', detail: 'ana@brightwater.example', state: 'done' },
            { title: 'Choose who can see it', state: 'current' },
            { title: 'Send a test message', state: 'pending' },
            { title: 'Finish', state: 'pending' },
          ]}
        />
      </NessiePageMargin>
    </NessieScreen>
  )
}
