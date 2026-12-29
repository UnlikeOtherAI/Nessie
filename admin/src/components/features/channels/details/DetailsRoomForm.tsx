import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { toChannelNameInput, toChannelSlug } from '@nessie/schemas'
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react'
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

const TEXT_FIELDS = ['description', 'label', 'topic'] as const
type TextField = typeof TEXT_FIELDS[number]
type SaveRefusal = { message: string; patch: Partial<Settings>; retryable: boolean }
type TextRefusal = SaveRefusal & { field: TextField }

const ROOM_FIELDS = [...TEXT_FIELDS, 'visibility'] as const
const ANNOUNCEMENT_FIELDS = ['adminOnlyPosting', 'mandatoryAnnouncements'] as const
// A choice goes back to what the room holds when it is refused; typed words stay to be corrected.
const CHOICES: readonly (keyof Settings)[] = ['adminOnlyPosting', 'mandatoryAnnouncements', 'visibility']
const FIELDS = [...ROOM_FIELDS, ...ANNOUNCEMENT_FIELDS]

const normalize = (patch: Partial<Settings>) => ({
  ...patch,
  ...(patch.topic === undefined ? {} : { topic: patch.topic.trim() }),
  ...(patch.description === undefined ? {} : { description: patch.description.trim() }),
})

const announcementConflict = (cause: unknown) => {
  if (!(cause instanceof ApiClientError) || cause.code !== 'CHANNEL_ANNOUNCEMENT_POLICY') return null
  const details = cause.details
  if (!details || typeof details !== 'object' || !('reason' in details)) return null
  switch (details.reason) {
    case 'public_required': return 'overhaul.announcementsNeedPublic'
    case 'mandatory_enabled': return 'overhaul.turnOffMandatory'
    case 'confirmation_required': return 'overhaul.confirmationsNeedPublic'
    case 'automation_attached': return 'overhaul.removeAutomations'
    default: return null
  }
}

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
 * against the last confirmed value. A refresh replaces only untouched fields,
 * so an edit to the topic never writes back an old name. The decision policy, its own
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
  const revision = useRef(channel.updatedAt)
  const edits = useRef<Partial<Settings>>({})
  const [draft, setDraft] = useState<Settings>(stored.current)
  // A switch rolls back, but a rejected text field stays on screen. Keep its retry available
  // across unrelated writes and never offer the previous value after a correction.
  const [choiceError, setChoiceError] = useState<SaveRefusal | null>(null)
  const [textErrors, setTextErrors] = useState<TextRefusal[]>([])
  // A second press can deliberately restore the opening value while the first
  // is in flight. Keep explicit edits until their own save settles.
  const syncDraft = useCallback((record?: ChannelRecord, settled?: Partial<Settings>) => {
    if (record && Date.parse(record.updatedAt) >= Date.parse(revision.current)) {
      revision.current = record.updatedAt
      stored.current = settingsOf(record)
    }
    if (settled) {
      for (const key of FIELDS) {
        if (key in settled && edits.current[key] === settled[key]) delete edits.current[key]
      }
    }
    const next = { ...stored.current, ...edits.current }
    setDraft((current) => FIELDS.some((key) => next[key] !== current[key]) ? next : current)
  }, [])

  useLayoutEffect(() => { syncDraft(channel) }, [syncDraft, channel])
  const admitted: readonly (keyof Settings)[] = [
    ...(canManage ? ROOM_FIELDS : []),
    ...(canConfigureAnnouncements ? ANNOUNCEMENT_FIELDS : []),
  ]

  const pending = textErrors.filter(({ field, patch }) => admitted.includes(field) && patch[field] === draft[field])
  const nameError = pending.find((issue) => !issue.retryable)?.message
  const retryableText = pending.filter((issue) => issue.retryable)
  const error = choiceError ?? retryableText[0]

  const { flush, save, saveAfterRest, state } = useAutosave<Partial<Settings>>(async (patch) => {
    setTextErrors((current) => current.filter(({ field }) => !(field in patch)))
    const changes = Object.fromEntries(Object.entries(normalize(patch))
      .filter(([key, value]) => admitted.includes(key as keyof Settings)
        && value !== stored.current[key as keyof Settings])) as Partial<Settings>
    if (Object.keys(changes).length === 0) {
      syncDraft(undefined, patch)
      return false
    }
    const saved = await updateChannel({
      channelId: channel.id,
      ...changes,
      ...(changes.topic === undefined ? {} : { topic: changes.topic || null }),
      ...(changes.description === undefined ? {} : { description: changes.description || null }),
    })
    syncDraft(saved, patch)
  }, (patch, cause) => {
    for (const key of CHOICES) if (key in patch) delete edits.current[key]
    syncDraft()
    const conflict = announcementConflict(cause)
    const message = formErrorMessage(cause, t('overhaul.saveChannelFailed'))
    const choices = Object.fromEntries(CHOICES.filter((key) => key in patch && patch[key] !== stored.current[key])
      .map((key) => [key, patch[key]]))
    setChoiceError(Object.keys(choices).length ? {
      message: conflict ? t(conflict) : message, patch: choices, retryable: !conflict,
    } : null)
    const taken = cause instanceof ApiClientError && cause.code === 'CHANNEL_SLUG_CONFLICT'
    const attempted = normalize(patch)
    const refused = TEXT_FIELDS.filter((field) => field in patch && attempted[field] !== stored.current[field])
    setTextErrors((current) => [
      ...current.filter(({ field }) => !(field in patch)),
      ...refused.map((field) => ({
        field,
        patch: { [field]: patch[field] },
        message: field === 'label' && taken ? t('createChannel.alreadyExists') : message,
        retryable: field !== 'label' || !taken,
      })),
    ])
  })
  const retry = () => {
    if (!error?.retryable) return
    if (choiceError) {
      const choices = Object.fromEntries(CHOICES.filter((key) => admitted.includes(key) && key in error.patch)
        .map((key) => [key, error.patch[key]]))
      Object.assign(edits.current, choices)
      syncDraft()
      setChoiceError(null)
      save(choices)
      return
    }
    save(Object.fromEntries(retryableText.map(({ field, patch }) => [field, patch[field]])))
  }
  const disabled = !canManage
  const nameMissing = !toChannelSlug(draft.label)
  const settled = nameError || state === 'failed' ? 'idle' : state

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    edits.current[key] = value
    syncDraft()
    setChoiceError(null)
    setTextErrors((current) => current.filter(({ field }) => field !== key))
  }
  const choose = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    set(key, value)
    save({ [key]: value })
  }
  const type = (key: 'description' | 'topic', value: string) => {
    set(key, value)
    saveAfterRest({ [key]: value })
  }
  const commitName = () => {
    if (edits.current.label === undefined) return
    const label = toChannelSlug(draft.label)
    edits.current.label = label
    syncDraft()
    // An empty name is held, with its rule on the field.
    if (label) save({ label })
  }
  const otherVisibility: RoomVisibility = draft.visibility === 'public' ? 'protected' : 'public'

  return (
    <div className="grid gap-4">
      {canManage || canConfigureAnnouncements ? (
        <div className="-mb-3 flex min-h-5 justify-end">
          <SaveStatus
            error={error?.message}
            onRetry={error?.retryable && admitted.some((key) => key in error.patch) ? retry : undefined}
            state={error && state !== 'saving' ? 'failed' : settled}
          />
        </div>
      ) : null}
      <FormField
        error={nameError ?? (canManage && nameMissing ? t('overhaul.nameRequired') : undefined)}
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
