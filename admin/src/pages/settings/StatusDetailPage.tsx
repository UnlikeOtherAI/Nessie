import { usePersonalSettingsPath } from '../../navigation/usePersonalSettingsPath'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { faTrash } from '@fortawesome/free-solid-svg-icons'
import { useNavigate, useParams } from 'react-router-dom'
import {
  useActivateStatus,
  useCreateStatusSchedule,
  useDeleteStatus,
  useDeleteStatusSchedule,
  useStatuses,
  useUpdateStatus,
} from '../../facades/statuses/hooks'
import { toFormErrors } from '../../facades/forms/form-errors'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { FormActions, FormError } from '../../components/shared/FormActions'
import { Input } from '../../components/shared/FormControls'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { Pill } from '../../components/primitives/Pill'
import { StatusEmojiPicker } from './statuses/StatusEmojiPicker'
import { StatusScheduleForm } from './statuses/StatusScheduleForm'
import { groupStatusSchedules } from './statuses/status-presentation'

/**
 * One status: what it is called and the schedules that turn it on.
 *
 * Reached by opening a row in the Status table. "Set active" and Delete are
 * the screen's own header actions rather than controls buried in the editor,
 * so what changes the world sits apart from what edits a draft.
 *
 * A status can also store a response agent, its instructions and contact
 * rules. Nothing reads them yet — inbound messages are not routed by them —
 * so they are not offered here (plan §9; whether to build that or drop the
 * fields is §12.7). They are hidden, not deleted: a save sends only what this
 * screen edits, and the service leaves every field it is not sent alone.
 */
export const StatusDetailPage = () => {
  const { t } = useTranslation('settings')
  const navigate = useNavigate()
  const settingsPath = usePersonalSettingsPath()
  const { statusId } = useParams<{ statusId?: string }>()
  const statuses = useStatuses()
  const statusRows = useMemo(() => statuses.data ?? [], [statuses.data])
  const status = statusRows.find((candidate) => candidate.id === statusId)

  const updateStatus = useUpdateStatus()
  const deleteStatus = useDeleteStatus()
  const activateStatus = useActivateStatus()
  const createSchedule = useCreateStatusSchedule()
  const deleteSchedule = useDeleteStatusSchedule()

  const [label, setLabel] = useState('')
  const [emoji, setEmoji] = useState('')
  const [clearAfterMinutes, setClearAfterMinutes] = useState<number | null>(null)
  const [saveError, setSaveError] = useState<string | undefined>(undefined)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  // Seed the editor once per status (key on id only). Keying on every field
  // would let a background ['statuses'] refetch — e.g. after toggling active —
  // overwrite the reader's in-progress edits.
  useEffect(() => {
    setLabel(status?.label ?? '')
    setEmoji(status?.emoji ?? '')
    setClearAfterMinutes(status?.clearAfterMinutes ?? null)
    setSaveError(undefined)
    setConfirmingDelete(false)
    // The fields are read at this render, never depended on — see above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.id])

  const backToList = () => void navigate(settingsPath('/settings/status'))

  if (!status) {
    // The header is rendered here too: loading, failure and not-found are
    // states of this screen, and a phone with no header has no Back at all.
    return (
      <SettingsPanel backLabel={t('statuses.back')} eyebrow={t('statuses.title')} onBack={backToList} title={t('statuses.status')}>
        <QueryState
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

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!label.trim()) return
    setSaveError(undefined)
    try {
      await updateStatus.mutateAsync({
        clearAfterMinutes,
        emoji: emoji.trim() || null,
        label: label.trim(),
        statusId: status.id,
      })
    } catch (error) {
      const { fieldErrors, formError } = toFormErrors(error)
      setSaveError(fieldErrors.label ?? formError ?? t('statuses.saveFailed'))
    }
  }

  const remove = async () => {
    setConfirmingDelete(false)
    await deleteStatus.mutateAsync(status.id)
    void navigate(settingsPath('/settings/status'), { replace: true })
  }

  const actions: PageHeaderAction[] = [
    {
      icon: faTrash,
      id: 'delete-status',
      label: deleteStatus.isPending ? t('statuses.deleting') : t('statuses.deleteStatus'),
      onSelect: () => setConfirmingDelete(true),
      priority: 10,
    },
    ...(status.activeNow
      ? []
      : [{
        id: 'set-active',
        label: t('statuses.setActive'),
        onSelect: () => activateStatus.mutate(status.id),
        primary: true,
        priority: 100,
      } satisfies PageHeaderAction]),
  ]

  return (
    <SettingsPanel
      actions={actions}
      backLabel={t('statuses.back')}
      eyebrow={t('statuses.title')}
      onBack={backToList}
      subtitle={
        <div className="flex flex-wrap items-center gap-2">
          <Pill height="control" tone={status.activeNow ? 'success' : 'muted'} uppercase={false}>
            {status.activeNow ? t('statuses.currentlyVisible') : t('statuses.notCurrentlyVisible')}
          </Pill>
          <p className="text-sm text-[color:var(--tx3)]">
            {t('statuses.scheduleCount', { count: groupStatusSchedules(status.schedules).length })}
          </p>
        </div>
      }
      title={status.label}
    >
      <div className="grid max-w-4xl gap-7">
        <form className="grid gap-5" onSubmit={save}>
          <div className="grid gap-3 sm:grid-cols-[88px_minmax(0,1fr)] sm:items-center">
            <StatusEmojiPicker className="h-[72px] w-[88px] justify-center [&>span:first-child]:text-4xl [&>svg]:hidden" label={t('statuses.statusIcon')} onChange={setEmoji} value={emoji} />
            <Input className="h-[72px] rounded-2xl px-5 text-2xl font-semibold" onChange={(event) => setLabel(event.target.value)} placeholder={t('statuses.statusLabelPlaceholder')} value={label} />
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm text-[color:var(--tx2)]">
            <label htmlFor="status-clear-after">{t('statuses.clearAutomatically')}</label>
            <select className="admin-input h-11 min-w-44" id="status-clear-after" onChange={(event) => setClearAfterMinutes(event.target.value === '' ? null : Number(event.target.value))} value={clearAfterMinutes ?? ''}>
              <option value="">{t('statuses.clearNever')}</option>
              {[15, 30, 60, 120, 240, 480, 1440].map((minutes) => <option key={minutes} value={minutes}>{t(`statuses.duration${minutes}`)}</option>)}
            </select>
          </div>
          <FormError>{saveError}</FormError>
          <FormActions><button className="admin-button admin-button-primary" type="submit">{t('statuses.saveStatus')}</button></FormActions>
        </form>

        <StatusScheduleForm
          createSchedule={createSchedule}
          deleteSchedule={deleteSchedule}
          selectedStatus={status}
        />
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
