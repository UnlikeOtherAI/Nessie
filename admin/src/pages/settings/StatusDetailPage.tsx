import { useOpenRoute } from '../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../navigation/usePersonalSettingsPath'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useParams } from 'react-router-dom'
import type { UserStatusRecord } from '../../lib/api-client'
import {
  canChangeActiveStatus, useActivateStatus, useClearActiveStatus, useCreateStatusSchedule, useDeleteStatus,
  useDeleteStatusSchedule, useStatuses, useUpdateStatus,
} from '../../facades/statuses/hooks'
import { toFormErrors } from '../../facades/forms/form-errors'
import { Button } from '../../components/primitives/Button'
import { Icon } from '../../components/primitives/icons'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { ConfirmMutationDialog } from '../../components/shared/ConfirmMutationDialog'
import { Input, Select } from '../../components/shared/FormControls'
import { QueryState } from '../../components/shared/QueryState'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { Switch } from '../../components/primitives/Switch'
import { StatusEmojiPicker } from './statuses/StatusEmojiPicker'
import { StatusScheduleForm } from './statuses/StatusScheduleForm'
import { groupStatusSchedules } from '../../components/features/statuses/status-presentation'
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
  const status = statuses.data?.find((candidate) => candidate.id === statusId)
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

  // The draft and its write queue belong to one status, even during navigation.
  return (
    <StatusEditor
      key={status.id}
      onBack={backToList}
      onDeleted={() => void navigate(settingsPath('/settings/status'), { replace: true })}
      statuses={statuses}
      status={status}
    />
  )
}

const StatusEditor = ({ status, statuses, onBack, onDeleted }: {
  status: UserStatusRecord
  statuses: ReturnType<typeof useStatuses>
  onBack: () => void
  onDeleted: () => void
}) => {
  const { t } = useTranslation('settings')
  const updateStatus = useUpdateStatus()
  const deleteStatus = useDeleteStatus()
  const activateStatus = useActivateStatus()
  const clearActiveStatus = useClearActiveStatus()
  const createSchedule = useCreateStatusSchedule()
  const deleteSchedule = useDeleteStatusSchedule()
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [label, setLabel] = useState(status.label)
  const [emoji, setEmoji] = useState(status.emoji ?? '')
  const [clearAfterMinutes, setClearAfterMinutes] = useState(status.clearAfterMinutes)
  const [refused, setRefused] = useState<{ patch: StatusPatch; message: string } | null>(null)
  // A refetch can lag a successful write. Roll back only the refused fields
  // and leave words typed since that request alone.
  const stored = useRef(status)
  const requestedLabel = useRef(status.label)
  const autosave = useAutosave<StatusPatch>(
    async (patch) => {
      stored.current = await updateStatus.mutateAsync({ ...patch, statusId: status.id })
    },
    (patch, error) => {
      const { fieldErrors, formError } = toFormErrors(error)
      setRefused({ patch, message: fieldErrors.label ?? formError ?? t('statuses.saveFailed') })
      const previous = stored.current
      if (patch.label !== undefined) {
        requestedLabel.current = previous.label
        setLabel((current) => current.trim() === patch.label ? previous.label : current)
      }
      if (patch.emoji !== undefined) setEmoji(previous.emoji ?? '')
      if (patch.clearAfterMinutes !== undefined) setClearAfterMinutes(previous.clearAfterMinutes)
    },
  )
  // Retrying needs to restore the controls as well as repeat the request.
  const change = (patch: StatusPatch) => {
    if (patch.label !== undefined) {
      requestedLabel.current = patch.label
      setLabel(patch.label)
    }
    if (patch.emoji !== undefined) setEmoji(patch.emoji ?? '')
    if (patch.clearAfterMinutes !== undefined) setClearAfterMinutes(patch.clearAfterMinutes)
    setRefused(null)
    autosave.save(patch)
  }

  // A status always has words: an emptied field goes back to the ones it has.
  const commitLabel = () => {
    const next = label.trim()
    if (next && next !== requestedLabel.current) change({ label: next })
    else setLabel(requestedLabel.current)
  }

  return (
    <SettingsPanel
      backLabel={t('statuses.back')}
      eyebrow={t('statuses.title')}
      onBack={onBack}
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
                onChange={(next) => change({ emoji: next.trim() || null })}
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
                onChange={(event) => change({
                  clearAfterMinutes: event.target.value === '' ? null : Number(event.target.value),
                })}
                value={clearAfterMinutes ?? ''}
              >
                <option value="">{t('statuses.clearNever')}</option>
                {[15, 30, 60, 120, 240, 480, 1440].map((minutes) => <option key={minutes} value={minutes}>{t(`statuses.duration${minutes}`)}</option>)}
              </Select>
            </div>
            <SaveStatus
              error={refused?.message}
              onRetry={refused ? () => change(refused.patch) : undefined}
              state={autosave.state}
            />
          </div>
          <QueryState query={statuses} errorLabel={t('statuses.loadFailed')} loadingLabel={t('statuses.loading')}>
            {() => (
              <SettingsRow
                layout="compact-action"
                title={t('statuses.activeManual')}
                description={status.activeNow ? t('statuses.currentlyVisible') : t('statuses.notCurrentlyVisible')}
              >
                <Switch
                  checked={status.isActive}
                  disabled={!canChangeActiveStatus(statuses) || activateStatus.isPending || clearActiveStatus.isPending}
                  label={t('statuses.activeManual')}
                  onChange={(next) => (next ? activateStatus.mutate(status.id) : clearActiveStatus.mutate())}
                />
              </SettingsRow>
            )}
          </QueryState>
        </SettingsGroup>

        <StatusScheduleForm
          createSchedule={createSchedule}
          deleteSchedule={deleteSchedule}
          selectedStatus={status}
        />

        <SettingsGroup title={t('statuses.deleteStatus')}>
          <SettingsRow layout="compact-action" title={status.label}>
            <Button compact onClick={() => setConfirmingDelete(true)} variant="danger">
              <Icon name="trash" size="sm" />
              {deleteStatus.isPending ? t('statuses.deleting') : t('statuses.deleteStatus')}
            </Button>
          </SettingsRow>
        </SettingsGroup>
      </div>

      <ConfirmMutationDialog
        body={status.rules.length > 0 ? t('statuses.deleteConfirmation') : t('statuses.deleteSchedulesConfirmation')}
        confirmLabel={t('common.delete')}
        errorFallback={t('statuses.saveFailed')}
        mutation={deleteStatus}
        onClose={() => setConfirmingDelete(false)}
        onSuccess={onDeleted}
        open={confirmingDelete}
        title={t('statuses.deleteConfirmationTitle', { label: status.label })}
        variables={status.id}
      />
    </SettingsPanel>
  )
}
