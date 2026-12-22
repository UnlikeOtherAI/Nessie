import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toFormErrors } from '../../../facades/forms/form-errors'
import { useCreateStatus } from '../../../facades/statuses/hooks'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { describeStatusPlansBriefly } from '../../../components/features/statuses/status-presentation'
import { useStatusesList } from '../../../components/features/statuses/useStatusesList'
import { AdminContent, useAdminList } from './AdminContent'

export default function Statuses({ publish }: AdminPublisher) {
  const { t, statuses, pageRows, busy, open, actionError, quickAdd, changeActive, footer, presets,
    createOpen, setCreateOpen } = useStatusesList()
  const { state, footer: controls } = useAdminList()
  const create = useCreateStatus()
  const [missing, setMissing] = useState(false)
  const pending = state(statuses, t('statuses.loadFailed'))
  const items: AdminItem[] = [
    { kind: 'row', id: 'description', label: t('statuses.description') },
    { kind: 'button', id: 'new', primary: true, label: t('statuses.newStatus'), disabled: busy,
      run: () => { setMissing(false); create.reset(); setCreateOpen(true) } },
  ]
  if (actionError) items.push({ id: 'action-error', kind: 'notice', tone: 'danger', label: actionError })
  if (pending) items.push(...pending)
  else {
    if (!pageRows.length) items.push({ id: 'empty', kind: 'empty', label: t('statuses.empty') })
    for (const status of pageRows) {
      items.push({ id: status.id, kind: 'row', label: [status.emoji, status.label].filter(Boolean).join(' '),
        detail: status.isActive ? t('statuses.activeManual')
          : describeStatusPlansBriefly(status.schedules) ?? t('statuses.manualOnly'),
        meta: status.activeNow ? t('statuses.active') : undefined, run: () => open(status.id),
        choices: busy ? [] : [{ id: 'active', label: t(status.isActive ? 'statuses.clearActive' : 'statuses.activate'),
          run: () => void changeActive(status.isActive ? undefined : status.id) }] })
    }
    items.push(...controls(footer), { id: 'quick', kind: 'row', label: t('statuses.quickAdd') })
    for (const [emoji, label] of presets) items.push({
      id: emoji, kind: 'button', label: emoji + ' ' + label, disabled: busy, run: () => void quickAdd(emoji, label),
    })
  }

  const close = () => { if (!create.isPending) setCreateOpen(false) }
  const { t: common } = useTranslation('common')
  const errors = create.isError ? toFormErrors(create.error) : undefined
  const sheet: AdminSheet | undefined = createOpen ? {
    title: t('statuses.newStatus'), close,
    items: [
      { id: 'emoji', kind: 'field', form: 'new', value: '', label: t('statuses.icon'), disabled: create.isPending },
      { id: 'label', kind: 'field', form: 'new', value: '', label: t('statuses.label'), required: true,
        disabled: create.isPending, placeholder: t('statuses.labelPlaceholder'),
        error: missing ? t('statuses.labelRequired') : errors?.fieldErrors.label },
      { id: 'submit', kind: 'submit', form: 'new', primary: true, disabled: create.isPending,
        label: t(create.isPending ? 'statuses.adding' : 'statuses.addStatus'), run: values => {
          const label = values.label?.trim()
          setMissing(!label)
          if (!label) return
          create.mutate({ label, emoji: values.emoji?.trim() || null }, {
            onSuccess: created => { setCreateOpen(false); open(created.id) },
          })
        } },
      { id: 'cancel', kind: 'button', label: common('cancel'), run: close, disabled: create.isPending },
    ],
  } : undefined
  if (sheet && errors && !errors.fieldErrors.label) sheet.items.unshift({ id: 'error', kind: 'notice',
    tone: 'danger', label: errors.formError ?? t('statuses.createFailed') })
  return <AdminContent publish={publish} title={t('statuses.title')} items={items} sheet={sheet} />
}
