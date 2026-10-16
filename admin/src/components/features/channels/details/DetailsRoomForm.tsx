import { useTranslation } from 'react-i18next'
import { toChannelNameInput, toChannelSlug } from '@nessie/schemas'
import { useId, useRef, useState } from 'react'
import { useUpdateChannel } from '../../../../facades/channels/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type { ChannelRecord } from '../../../../lib/api-client'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { Input, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { SaveStatus } from '../../../shared/SaveStatus'
import { SwitchRow } from '../../../shared/SwitchRow'
import { useAutosave } from '../../../../hooks/useAutosave'

type RoomVisibility = 'public' | 'protected'

type Settings = {
  adminOnlyPosting: boolean
  description: string
  label: string
  mandatoryAnnouncements: boolean
  topic: string
  visibility: RoomVisibility
}

const settingsOf = (channel: ChannelRecord): Settings => ({
  adminOnlyPosting: channel.adminOnlyPosting === true,
  description: channel.description ?? '',
  label: channel.label,
  mandatoryAnnouncements: channel.mandatoryAnnouncements === true,
  topic: channel.topic ?? '',
  visibility: channel.visibility === 'protected' ? 'protected' : 'public',
})

const ROOM_FIELDS = ['description', 'label', 'topic', 'visibility'] as const
const ANNOUNCEMENT_FIELDS = ['adminOnlyPosting', 'mandatoryAnnouncements'] as const
// A choice goes back to what the room holds when it is refused; typed words stay to be corrected.
const CHOICES: readonly (keyof Settings)[] = ['adminOnlyPosting', 'mandatoryAnnouncements', 'visibility']

type DetailsRoomFormProps = {
  /** `viewerCanManage`: the room's name, topic, description and visibility. */
  canManage: boolean
  /**
   * `viewerCanConfigureAnnouncements`: the two announcement settings, which an
   * organisation owner or admin, or the owner or admin of the room's own team,
   * may change without the room's ordinary management (team-model.md).
   */
  canConfigureAnnouncements: boolean
  channel: ChannelRecord
}

/**
 * A room's name, topic, description, visibility and two announcement
 * switches, each saved as it changes (docs/standards/design-system.md →
 * "Settings save as they change"): the name when it is left or Enter is
 * pressed, the topic and description when typing rests, a visibility or a
 * switch when it is chosen. Each write sends only what changed, measured
 * against what the person started from rather than the live record — a
 * refresh that lands while they type (somebody else's topic edit) is never
 * overwritten by a field they did not touch, and the decision policy, its own
 * section, is never part of it. Each field is sent only by somebody its own
 * gate admits, so a team admin's announcement change carries no name.
 *
 * A refused name (one already taken here) is said on the Name field; any other
 * refusal on the one save line. What a visibility change does is said before
 * it is chosen: making a room protected ends any standing computer access a
 * ticket trigger's work holds in it (docs/standards/ticket-work-machine-access.md).
 */
export const DetailsRoomForm = ({ canConfigureAnnouncements, canManage, channel }: DetailsRoomFormProps) => {
  const { t } = useTranslation('channels')
  const { mutateAsync: updateChannel } = useUpdateChannel()
  const announcementsId = useId()
  const stored = useRef<Settings>(settingsOf(channel))
  const [draft, setDraft] = useState<Settings>(stored.current)
  const [error, setError] = useState<{ message: string; onName: boolean } | null>(null)
  const latest = useRef(draft)
  latest.current = draft
  const refused = useRef<readonly (keyof Settings)[]>([])

  const autosave = useAutosave<Partial<Settings>>(async (patch) => {
    const admitted = [
      ...(canManage ? ROOM_FIELDS : []),
      ...(canConfigureAnnouncements ? ANNOUNCEMENT_FIELDS : []),
    ] as readonly (keyof Settings)[]
    const changes = Object.fromEntries(Object.entries(patch)
      .filter(([key, value]) => admitted.includes(key as keyof Settings)
        && value !== stored.current[key as keyof Settings])) as Partial<Settings>
    if (Object.keys(changes).length === 0) return
    await updateChannel({
      channelId: channel.id,
      ...changes,
      ...(changes.topic === undefined ? {} : { topic: changes.topic || null }),
      ...(changes.description === undefined ? {} : { description: changes.description || null }),
    })
    stored.current = { ...stored.current, ...changes }
  }, (patch, cause) => {
    refused.current = Object.keys(patch) as (keyof Settings)[]
    const back = Object.fromEntries(Object.keys(patch)
      .filter((key) => CHOICES.includes(key as keyof Settings))
      .map((key) => [key, stored.current[key as keyof Settings]]))
    setDraft((current) => ({ ...current, ...back }))
    setError({ message: formErrorMessage(cause, t('overhaul.saveChannelFailed')), onName: 'label' in patch })
  })
  const { flush, save, saveAfterRest, state } = autosave
  /** Sends the refused words again as they stand now; a refused choice is simply made again. */
  const retry = () => save(Object.fromEntries(refused.current
    .filter((key) => !CHOICES.includes(key))
    .map((key) => [key, key === 'label' ? toChannelSlug(latest.current.label) : latest.current[key]])))
  const disabled = !canManage
  const nameMissing = !toChannelSlug(draft.label)

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setError(null)
  }
  const choose = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    set(key, value)
    save({ [key]: value })
  }
  const type = (key: 'description' | 'topic', value: string) => {
    set(key, value)
    saveAfterRest({ [key]: value.trim() })
  }
  const commitName = () => {
    const label = toChannelSlug(draft.label)
    setDraft((current) => ({ ...current, label }))
    // An empty name is held, with its rule on the field.
    if (label) save({ label })
  }
  const otherVisibility: RoomVisibility = draft.visibility === 'public' ? 'protected' : 'public'

  return (
    <div className="grid gap-4">
      {canManage || canConfigureAnnouncements ? (
        <div className="-mb-3 flex min-h-5 justify-end">
          <SaveStatus
            error={error && !error.onName ? error.message : null}
            onRetry={retry}
            state={error?.onName ? 'idle' : state}
          />
        </div>
      ) : null}
      <FormField
        error={error?.onName ? error.message : canManage && nameMissing ? t('overhaul.nameRequired') : undefined}
        help={t('overhaul.nameRules')}
        label={t('overhaul.name')}
        required
      >
        <Input
          autoComplete="off"
          disabled={disabled}
          onBlur={commitName}
          onChange={(event) => set('label', toChannelNameInput(event.target.value))}
          onKeyDown={(event) => { if (event.key === 'Enter') commitName() }}
          value={draft.label}
        />
      </FormField>
      <FormField label={t('overhaul.topic')}>
        <Input
          autoComplete="off"
          disabled={disabled}
          onBlur={flush}
          onChange={(event) => type('topic', event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') flush() }}
          placeholder={t('overhaul.channelAbout')}
          value={draft.topic}
        />
      </FormField>
      <FormField label={t('overhaul.description')}>
        <Textarea
          disabled={disabled}
          onBlur={flush}
          onChange={(event) => type('description', event.target.value)}
          placeholder={t('overhaul.longDescription')}
          rows={3}
          value={draft.description}
        />
      </FormField>
      <ChoiceGroup<RoomVisibility>
        label={t('overhaul.whoCanSee')}
        onChange={(visibility) => choose('visibility', visibility)}
        options={(['public', 'protected'] as const).map((value) => ({
          description: t(`overhaul.visibility.${value}Description`),
          disabled,
          label: t(`overhaul.visibility.${value}`),
          value,
        }))}
        value={draft.visibility}
        variant="card"
      />
      {canManage ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {t(`overhaul.visibility.${otherVisibility}Consequence`)}
        </p>
      ) : null}

      <div aria-labelledby={announcementsId} className="grid gap-3 border-t border-[color:var(--sep)] pt-4" role="group">
        <SectionLabel as="h2" id={announcementsId} size="sm">{t('overhaul.announcements')}</SectionLabel>
        {!canConfigureAnnouncements ? (
          <p className="text-sm text-[color:var(--tx3)]">
            {t('overhaul.announcementManagePermission')}
          </p>
        ) : null}
        <SwitchRow
          checked={draft.adminOnlyPosting}
          description={t('overhaul.adminsCanPost')}
          disabled={!canConfigureAnnouncements}
          label={t('overhaul.readOnlyMembers')}
          onChange={(value) => choose('adminOnlyPosting', value)}
        />
        <SwitchRow
          checked={draft.mandatoryAnnouncements}
          description={t('overhaul.announcementAlertDetail')}
          disabled={!canConfigureAnnouncements}
          label={t('overhaul.mandatoryAnnouncements')}
          onChange={(value) => choose('mandatoryAnnouncements', value)}
        />
      </div>
    </div>
  )
}
