import { useTranslation } from 'react-i18next'
import { toChannelNameInput, toChannelSlug } from '@nessie/schemas'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { useUpdateChannel } from '../../../../facades/channels/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type { ChannelRecord } from '../../../../lib/api-client'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { FormActions, FormError, FormSuccess } from '../../../shared/FormActions'
import { Input, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { SwitchRow } from '../../../shared/SwitchRow'
import { usePatchQueue } from '../../../../hooks/usePatchQueue'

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
 * A room's name, topic, description and visibility under one Save, and its
 * two announcement switches, which save as they are pressed — each sends only
 * its own field, so a half-typed name never rides along. Only what the person
 * changed is sent, measured
 * against what they started from rather than the live record: a refresh that
 * lands while they type (somebody else's topic edit) is never overwritten by a
 * field they did not touch, and the decision policy — its own section — is
 * never part of this save. Each field is sent only by somebody its own gate
 * admits, so a team admin's announcement change carries no name.
 *
 * A refused save that changed the name (a name already taken here) is said on
 * the Name field, as the settings dialog this replaced did; any other refusal
 * is said under the form.
 *
 * Changing visibility says what it does before it is saved: making a room
 * protected ends any standing computer access a ticket trigger's work holds
 * in it (docs/standards/ticket-work-machine-access.md).
 */
export const DetailsRoomForm = ({ canConfigureAnnouncements, canManage, channel }: DetailsRoomFormProps) => {
  const { t } = useTranslation('channels')
  const updateChannel = useUpdateChannel()
  const announcementsId = useId()
  const [initial, setInitial] = useState<Settings>(() => settingsOf(channel))
  const [draft, setDraft] = useState<Settings>(initial)
  const [error, setError] = useState<{ message: string; onName: boolean } | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (!saved) return
    const id = window.setTimeout(() => setSaved(false), 2500)
    return () => window.clearTimeout(id)
  }, [saved])

  const nextLabel = toChannelSlug(draft.label)
  const changes = {
    ...(canManage && nextLabel !== initial.label ? { label: nextLabel } : {}),
    ...(canManage && draft.topic !== initial.topic ? { topic: draft.topic.trim() || null } : {}),
    ...(canManage && draft.description !== initial.description
      ? { description: draft.description.trim() || null }
      : {}),
    ...(canManage && draft.visibility !== initial.visibility ? { visibility: draft.visibility } : {}),
  }
  const changed = Object.keys(changes).length > 0
  const pending = updateChannel.isPending
  const disabled = !canManage || pending
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setError(null)
  }
  type Announcement = Pick<Settings, 'adminOnlyPosting' | 'mandatoryAnnouncements'>
  const { mutateAsync: updateChannelAsync } = updateChannel
  const announcements = usePatchQueue<Partial<Announcement>>(
    async (patch) => {
      await updateChannelAsync({ channelId: channel.id, ...patch })
      setInitial((current) => ({ ...current, ...patch }))
    },
    (patch, cause) => {
      // Drawn back to what the room holds, the rest of the form untouched.
      setDraft((current) => ({
        ...current,
        ...Object.fromEntries(Object.keys(patch).map((key) => [key, initial[key as keyof Announcement]])),
      }))
      setError({ message: formErrorMessage(cause, t('overhaul.saveChannelFailed')), onName: false })
    },
  )
  const press = (key: keyof Announcement, value: boolean) => {
    set(key, value)
    announcements.save({ [key]: value })
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!nextLabel || !changed) return
    setError(null)
    try {
      await updateChannel.mutateAsync({ channelId: channel.id, ...changes })
      const next = { ...draft, label: nextLabel }
      setInitial(next)
      setDraft(next)
      setSaved(true)
    } catch (cause) {
      setError({
        message: formErrorMessage(cause, t('overhaul.saveChannelFailed')),
        onName: 'label' in changes,
      })
    }
  }

  return (
    <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
      <FormField
        error={error?.onName ? error.message : undefined}
        help={t('overhaul.nameRules')}
        label={t('overhaul.name')}
        required
      >
        <Input
          autoComplete="off"
          disabled={disabled}
          onBlur={() => setDraft((current) => ({ ...current, label: toChannelSlug(current.label) }))}
          onChange={(event) => set('label', toChannelNameInput(event.target.value))}
          value={draft.label}
        />
      </FormField>
      <FormField label={t('overhaul.topic')}>
        <Input
          autoComplete="off"
          disabled={disabled}
          onChange={(event) => set('topic', event.target.value)}
          placeholder={t('overhaul.channelAbout')}
          value={draft.topic}
        />
      </FormField>
      <FormField label={t('overhaul.description')}>
        <Textarea
          disabled={disabled}
          onChange={(event) => set('description', event.target.value)}
          placeholder={t('overhaul.longDescription')}
          rows={3}
          value={draft.description}
        />
      </FormField>
      <ChoiceGroup<RoomVisibility>
        label={t('overhaul.whoCanSee')}
        onChange={(visibility) => set('visibility', visibility)}
        options={(['public', 'protected'] as const).map((value) => ({
          description: t(`overhaul.visibility.${value}Description`),
          disabled,
          label: t(`overhaul.visibility.${value}`),
          value,
        }))}
        value={draft.visibility}
        variant="card"
      />
      {draft.visibility !== initial.visibility ? (
        <p className="text-sm text-[color:var(--tx2)]" role="status">
          {t(`overhaul.visibility.${draft.visibility}Consequence`)}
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
          onChange={(value) => press('adminOnlyPosting', value)}
        />
        <SwitchRow
          checked={draft.mandatoryAnnouncements}
          description={t('overhaul.announcementAlertDetail')}
          disabled={!canConfigureAnnouncements}
          label={t('overhaul.mandatoryAnnouncements')}
          onChange={(value) => press('mandatoryAnnouncements', value)}
        />
      </div>

      <FormError>{error && !error.onName ? error.message : undefined}</FormError>
      <FormSuccess>{saved ? t('overhaul.saved') : undefined}</FormSuccess>
      {canManage ? (
        <FormActions>
          <button
            className="admin-button admin-button-primary"
            disabled={!nextLabel || !changed || pending}
            type="submit"
          >
            {pending ? t('overhaul.saving') : t('overhaul.save')}
          </button>
        </FormActions>
      ) : null}
    </form>
  )
}
