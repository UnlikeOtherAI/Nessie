import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import {
  useActivateStatus, useClearActiveStatus, useDeleteStatus, useStatuses, useUpdateStatus,
} from '../../../facades/statuses/hooks'
import { formErrorMessage, toFormErrors } from '../../../facades/forms/form-errors'
import type { UserStatusRecord } from '../../../lib/api-client'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { AdminContent, useAdminList } from './AdminContent'
import { useStatusPlans } from './useStatusPlans'

export default function StatusDetail({ publish }: AdminPublisher) {
  const { t } = useTranslation('settings')
  const id = useLocation().pathname.split('/').at(-1)
  const statuses = useStatuses()
  const { state } = useAdminList()
  const pending = state(statuses, t('statuses.loadFailed'))
  const status = statuses.data?.find(entry => entry.id === id)
  if (!pending && status) return <StatusEditor key={status.id} status={status} publish={publish} />
  return <AdminContent publish={publish} title={t('statuses.status')}
    items={pending ?? [{ id: 'missing', kind: 'empty', label: t('statuses.notFound') }]} />
}

function StatusEditor({ status, publish }: AdminPublisher & { status: UserStatusRecord }) {
  const { t } = useTranslation('settings')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const active = useActivateStatus()
  const clear = useClearActiveStatus()
  const update = useUpdateStatus()
  const remove = useDeleteStatus()
  const plans = useStatusPlans(status)
  const [edit, setEdit] = useState<'details' | 'delete'>()
  const [missing, setMissing] = useState(false)
  const close = () => { if (!update.isPending && !remove.isPending) setEdit(undefined) }
  const changeActive = () => {
    active.reset()
    clear.reset()
    if (status.activeNow) clear.mutate()
    else active.mutate(status.id)
  }
  const changeDuration = (minutes: number | null) => {
    if (!update.isPending) update.mutate({ statusId: status.id, clearAfterMinutes: minutes })
  }
  const items: AdminItem[] = [
    { id: 'name', kind: 'row', label: [status.emoji, status.label].filter(Boolean).join(' '),
      detail: t(status.activeNow ? 'statuses.currentlyVisible' : 'statuses.notCurrentlyVisible'),
      run: () => { if (!update.isPending) { update.reset(); setMissing(false); setEdit('details') } } },
    { id: 'active', kind: 'button', disabled: active.isPending || clear.isPending,
      label: t(status.activeNow ? 'statuses.clearActive' : 'statuses.activate'), run: changeActive },
    { id: 'clear', kind: 'select', label: t('statuses.clearAutomatically'),
      selected: String(status.clearAfterMinutes ?? 0),
      choices: [{ id: '0', label: t('statuses.clearNever'), run: () => changeDuration(null) },
        ...[15, 30, 60, 120, 240, 480, 1440].map(minutes => ({ id: String(minutes),
          label: t(`statuses.duration${minutes}`), run: () => changeDuration(minutes) }))] },
  ]
  const error = active.error ?? clear.error ?? (!edit && update.error)
  if (error) items.push({ id: 'update-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(error, t('statuses.saveFailed')) })
  items.push(...plans.items, {
    id: 'delete', kind: 'button', danger: true, label: t('statuses.deleteStatus'),
    disabled: plans.busy || update.isPending, run: () => { remove.reset(); setEdit('delete') },
  })
  let sheet: AdminSheet | undefined = plans.sheet
  if (edit === 'details') {
    const errors = update.isError ? toFormErrors(update.error) : undefined
    sheet = { title: t('statuses.status'), close, items: [
      { id: 'emoji', kind: 'field', form: 'edit', value: status.emoji ?? '', label: t('statuses.statusIcon'),
        disabled: update.isPending },
      { id: 'label', kind: 'field', form: 'edit', value: status.label, label: t('statuses.label'),
        required: true, disabled: update.isPending,
        error: missing ? t('statuses.labelRequired') : errors?.fieldErrors.label },
      { id: 'save', kind: 'submit', form: 'edit', primary: true, label: common('save'), disabled: update.isPending,
        run: values => {
          const label = values.label?.trim()
          setMissing(!label)
          if (!label) return
          const emoji = values.emoji?.trim() || null
          if (label === status.label && emoji === status.emoji) return close()
          update.mutate({ statusId: status.id, label, emoji }, { onSuccess: () => setEdit(undefined) })
        } },
    ] }
    if (errors && !errors.fieldErrors.label) sheet.items.unshift({ id: 'error', kind: 'notice', tone: 'danger',
      label: errors.formError ?? t('statuses.saveFailed') })
  }
  if (edit === 'delete') {
    sheet = { title: t('statuses.deleteConfirmationTitle', { label: status.label }), close, items: [
      { id: 'warning', kind: 'notice', tone: 'warning',
        label: t(status.rules.length ? 'statuses.deleteConfirmation' : 'statuses.deleteSchedulesConfirmation') },
      { id: 'confirm', kind: 'button', danger: true, primary: true, disabled: remove.isPending,
        label: t(remove.isPending ? 'statuses.deleting' : 'statuses.deleteStatus'),
        run: () => remove.mutate(status.id, {
          onSuccess: () => void open(settingsPath('/settings/status'), { replace: true }),
        }) },
    ] }
    if (remove.error) sheet.items.unshift({ id: 'error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(remove.error, t('statuses.saveFailed')) })
  }
  if (sheet && edit) sheet.items.push({ id: 'cancel', kind: 'button', label: common('cancel'), run: close,
    disabled: update.isPending || remove.isPending })
  return <AdminContent publish={publish} items={items} title={status.label} sheet={sheet} />
}
