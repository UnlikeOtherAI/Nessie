import { useOpenRoute } from '../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../navigation/usePersonalSettingsPath'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useParams } from 'react-router-dom'
import { useActivateStatus, useClearActiveStatus, useCreateStatusSchedule, useDeleteStatus, useDeleteStatusSchedule, useStatuses, useUpdateStatus } from '../../facades/statuses/hooks'
import { toFormErrors } from '../../facades/forms/form-errors'
import { Icon } from '../../components/primitives/icons'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { Input, Select } from '../../components/shared/FormControls'
import { QueryState } from '../../components/shared/QueryState'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { Switch } from '../../components/primitives/Switch'
import { StatusEmojiPicker } from './statuses/StatusEmojiPicker'
import { StatusScheduleForm } from './statuses/StatusScheduleForm'
import { groupStatusSchedules } from './statuses/status-presentation'
import { useAutosave } from '../../hooks/useAutosave'

type StatusPatch = { clearAfterMinutes?: number | null; emoji?: string | null; label?: string }

/**
 * One status: what it is called and the schedules that turn it on.
 *
 * Reached by opening a row in the Status table. Whether it is active leads
 * the page as a switch; its picture, words and automatic end are one line
 * under it; Delete sits in a group of its own at the bottom.
 *
 * A status can also store a response agent, its instructions and contact
 * rules. Nothing reads them yet — inbound messages are not routed by them —
 * so they are not offered here (plan §9; whether to build that or drop the
 * fields is §12.7). They are hidden, not deleted: a save sends only what this
 * screen edits, and the service leaves every field it is not sent alone.
 */
export const StatusDetailPage = () => {
  const { t } = useTranslation('settings')
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const { statusId } = useParams<{ statusId?: string }>()
  const statuses = useStatuses()
  const statusRows = useMemo(() => statuses.data ?? [], [statuses.data])
  const status = statusRows.find((candidate) => candidate.id === statusId)

  const updateStatus = useUpdateStatus()
  const deleteStatus = useDeleteStatus()
  const activateStatus = useActivateStatus()
  const clearActiveStatus = useClearActiveStatus()
  const createSchedule = useCreateStatusSchedule()
  const deleteSchedule = useDeleteStatusSchedule()

  const [label, setLabel] = useState('')
  const [emoji, setEmoji] = useState('')
  const [clearAfterMinutes, setClearAfterMinutes] = useState<number | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  // Each part saves as it changes: the words when they are left, the picture
  // when it is picked, the automatic end when it is chosen. The route takes
  // what it is sent and leaves the rest alone; a refusal puts back what it held.
  const autosave = useAutosave<StatusPatch>(
    (patch) => updateStatus.mutateAsync({ ...patch, statusId: statusId ?? '' }),
    (patch, error) => {
      const { fieldErrors, formError } = toFormErrors(error)
      setSaveError(fieldErrors.label ?? formError ?? t('statuses.saveFailed'))
      if (patch.label !== undefined) setLabel(status?.label ?? '')
      if (patch.emoji !== undefined) setEmoji(status?.emoji ?? '')
      if (patch.clearAfterMinutes !== undefined) setClearAfterMinutes(status?.clearAfterMinutes ?? null)
    },
  )
  const change = (patch: StatusPatch) => {
    setSaveError(null)
    autosave.save(patch)
  }

  // Seed the editor once per status (key on id only). Keying on every field
  // would let a background ['statuses'] refetch — e.g. after toggling active —
  // overwrite the reader's in-progress edits.
  useEffect(() => {
    setLabel(status?.label ?? '')
    setEmoji(status?.emoji ?? '')
    setClearAfterMinutes(status?.clearAfterMinutes ?? null)
    setSaveError(null)
    setConfirmingDelete(false)
    // The fields are read at this render, never depended on — see above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.id])

  const backToList = () => void navigate(settingsPath('/settings/status'))

  if (!status) {
    // The header is rendered here too: loading, failure and not-found are
    // states of this screen, and a phone with no header has no Back at all.
    return (
      <SettingsPanel backLabel={t('statuses.back')} eyebrow={t('statuses.title')}
        onBack={backToList} pending={statuses.isLoading} title={t('statuses.status')}>
        <QueryState loadingVariant="detail"
          className="py-12"
          emptyLabel={t('statuses.notFound')}
          errorLabel={t('statuses.loadFailed')}
          isEmpty
          loadingLabel={t('statuses.loading')}
          query={statuses}
        >
          {() => null}
        </QueryState>
      </SettingsPanel>
    )
  }

  // A status always has words: an emptied field goes back to the ones it has.
  const commitLabel = () => {
    const next = label.trim()
    if (!next) {
      setLabel(status.label)
      return
    }
    if (next !== status.label) change({ label: next })
  }

  const remove = async () => {
    setConfirmingDelete(false)
    await deleteStatus.mutateAsync(status.id)
    void navigate(settingsPath('/settings/status'), { replace: true })
  }

  return (
    <SettingsPanel
      backLabel={t('statuses.back')}
      eyebrow={t('statuses.title')}
      onBack={backToList}
      subtitle={t('statuses.scheduleCount', { count: groupStatusSchedules(status.schedules).length })}
      title={status.label}
    >
      <div className="grid gap-8">
        {/* One object: what the status is — its picture, its words, when it
            ends by itself, each saved as it changes — and under a rule whether
            people see it right now. */}
        <SettingsGroup title={t('statuses.status')}>
          <div className="settings-group-inset grid gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <StatusEmojiPicker
                className="h-9 w-11 justify-center [&>span:first-child]:text-xl [&>svg]:hidden"
                label={t('statuses.statusIcon')}
                onChange={(next) => {
                  setEmoji(next)
                  change({ emoji: next.trim() || null })
                }}
                value={emoji}
              />
              <Input
                aria-label={t('statuses.statusLabelPlaceholder')}
                className="min-w-40 flex-1"
                onBlur={commitLabel}
                onChange={(event) => setLabel(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commitLabel()
                }}
                placeholder={t('statuses.statusLabelPlaceholder')}
                value={label}
              />
              <label className="text-sm text-[color:var(--tx2)]" htmlFor="status-clear-after">{t('statuses.clearAutomatically')}</label>
              <Select
                className="max-w-44"
                id="status-clear-after"
                onChange={(event) => {
                  const next = event.target.value === '' ? null : Number(event.target.value)
                  setClearAfterMinutes(next)
                  change({ clearAfterMinutes: next })
                }}
                value={clearAfterMinutes ?? ''}
              >
                <option value="">{t('statuses.clearNever')}</option>
                {[15, 30, 60, 120, 240, 480, 1440].map((minutes) => <option key={minutes} value={minutes}>{t(`statuses.duration${minutes}`)}</option>)}
              </Select>
            </div>
            <SaveStatus error={saveError} onRetry={autosave.retry} state={autosave.state} />
          </div>
          <SettingsRow
            layout="compact-action"
            title={status.activeNow ? t('statuses.currentlyVisible') : t('statuses.notCurrentlyVisible')}
          >
            <Switch
              checked={status.activeNow}
              disabled={activateStatus.isPending || clearActiveStatus.isPending}
              label={t('statuses.setActive')}
              onChange={(next) => (next ? activateStatus.mutate(status.id) : clearActiveStatus.mutate())}
            />
          </SettingsRow>
        </SettingsGroup>

        <StatusScheduleForm
          createSchedule={createSchedule}
          deleteSchedule={deleteSchedule}
          selectedStatus={status}
        />

        <SettingsGroup title={t('statuses.deleteStatus')}>
          <SettingsRow layout="compact-action" title={status.label}>
            <button className="admin-button admin-button-secondary admin-button-danger admin-button-compact"
              onClick={() => setConfirmingDelete(true)} type="button">
              <Icon name="trash" size="sm" />
              {deleteStatus.isPending ? t('statuses.deleting') : t('statuses.deleteStatus')}
            </button>
          </SettingsRow>
        </SettingsGroup>
      </div>

      <ConfirmDialog
        body={status.rules.length > 0
          ? t('statuses.deleteConfirmation')
          : t('statuses.deleteSchedulesConfirmation')}
        confirmLabel={t('common.delete')}
        destructive
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={() => void remove()}
        open={confirmingDelete}
        pending={deleteStatus.isPending}
        title={t('statuses.deleteConfirmationTitle', { label: status.label })}
      />
    </SettingsPanel>
  )
}
