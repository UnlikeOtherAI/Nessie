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
import { DetailsSwitchRow } from './DetailsSwitchRow'

type RoomVisibility = 'public' | 'protected'

const VISIBILITY_COPY: Record<RoomVisibility, { consequence: string; description: string; label: string }> = {
  protected: {
    consequence:
      'Once saved, people outside this channel can no longer find it, and any computer access a ticket automation holds here ends.',
    description: 'Only the people in it can read it. Everyone else has to be added.',
    label: 'Protected',
  },
  public: {
    consequence: 'Once saved, everyone in the organisation can find this channel and join it.',
    description: 'Everyone in the organisation can find it and join.',
    label: 'Public',
  },
}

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
 * A room's name, topic, description and visibility, and its announcement
 * settings, under one Save. Only what the person changed is sent, measured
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
    ...(canConfigureAnnouncements && draft.adminOnlyPosting !== initial.adminOnlyPosting
      ? { adminOnlyPosting: draft.adminOnlyPosting }
      : {}),
    ...(canConfigureAnnouncements && draft.mandatoryAnnouncements !== initial.mandatoryAnnouncements
      ? { mandatoryAnnouncements: draft.mandatoryAnnouncements }
      : {}),
  }
  const changed = Object.keys(changes).length > 0
  const pending = updateChannel.isPending
  const disabled = !canManage || pending
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setError(null)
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
        message: formErrorMessage(cause, 'The channel could not be saved.'),
        onName: 'label' in changes,
      })
    }
  }

  return (
    <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
      <FormField
        error={error?.onName ? error.message : undefined}
        help="Lowercase letters, numbers and hyphens. Spaces become hyphens."
        label="Name"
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
      <FormField label="Topic">
        <Input
          autoComplete="off"
          disabled={disabled}
          onChange={(event) => set('topic', event.target.value)}
          placeholder="What is this channel about?"
          value={draft.topic}
        />
      </FormField>
      <FormField label="Description">
        <Textarea
          disabled={disabled}
          onChange={(event) => set('description', event.target.value)}
          placeholder="Longer description (optional)"
          rows={3}
          value={draft.description}
        />
      </FormField>
      <ChoiceGroup<RoomVisibility>
        label="Who can see it"
        onChange={(visibility) => set('visibility', visibility)}
        options={(['public', 'protected'] as const).map((value) => ({
          description: VISIBILITY_COPY[value].description,
          disabled,
          label: VISIBILITY_COPY[value].label,
          value,
        }))}
        value={draft.visibility}
        variant="card"
      />
      {draft.visibility !== initial.visibility ? (
        <p className="text-sm text-[color:var(--tx2)]" role="status">
          {VISIBILITY_COPY[draft.visibility].consequence}
        </p>
      ) : null}

      <div aria-labelledby={announcementsId} className="grid gap-3 border-t border-[color:var(--sep)] pt-4" role="group">
        <SectionLabel as="h2" id={announcementsId} size="sm">Announcements</SectionLabel>
        {!canConfigureAnnouncements ? (
          <p className="text-sm text-[color:var(--tx3)]">
            Only an organisation owner or admin, or an owner or admin of this channel’s team, can change these.
          </p>
        ) : null}
        <DetailsSwitchRow
          checked={draft.adminOnlyPosting}
          description="Only organisation and team administrators can post. Administrators still join before posting."
          disabled={!canConfigureAnnouncements || pending}
          label="Read-only for members"
          onChange={(value) => set('adminOnlyPosting', value)}
        />
        <DetailsSwitchRow
          checked={draft.mandatoryAnnouncements}
          description="Every active person in this channel’s team or organisation receives an in-app alert for admin posts. Muting the channel cannot turn these alerts off. This requires a public channel."
          disabled={!canConfigureAnnouncements || pending}
          label="Mandatory admin announcements"
          onChange={(value) => set('mandatoryAnnouncements', value)}
        />
      </div>

      <FormError>{error && !error.onName ? error.message : undefined}</FormError>
      <FormSuccess>{saved ? 'Saved.' : undefined}</FormSuccess>
      <FormActions>
        <button
          className="admin-button admin-button-primary"
          disabled={!(canManage || canConfigureAnnouncements) || !nextLabel || !changed || pending}
          type="submit"
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
      </FormActions>
    </form>
  )
}
