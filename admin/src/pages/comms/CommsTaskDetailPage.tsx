import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ClientTaskReferenceSchema } from '@nessie/schemas'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useClientTask, useClientTaskPeople, useClientTaskWrite, clientTaskPath } from '../../facades/comms/client-tasks'
import { crmRecordPath, useCrmRecordDetail } from '../../facades/comms-crm/records'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { FormField } from '../../components/shared/FormField'
import { Input, Textarea } from '../../components/shared/FormControls'
import { RecipientBar } from '../../components/shared/RecipientBar'
import { Notice } from '../../components/primitives/Notice'

const localTime = (value: string | null) => {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
export const CommsTaskDetailPage = () => {
  const { t } = useTranslation('commsCrm')
  const navigate = useOpenRoute()
  const { taskId } = useParams()
  const [params, setParams] = useSearchParams()
  const { me, token } = useAuthSession()
  const isNew = taskId === 'new'
  const taskQuery = useClientTask(isNew ? '' : taskId ?? '')
  const item = taskQuery.data
  const reference = ClientTaskReferenceSchema.safeParse(isNew ? Object.fromEntries(params) : item?.task.clientReference)
  const ref = reference.success ? reference.data : null
  const record = useCrmRecordDetail(ref ? { ...ref, kind: 'objects' } : null, ref?.recordId ?? '')
  const people = useClientTaskPeople()
  const write = useClientTaskWrite()
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [reminder, setReminder] = useState(true)
  const [reminderTime, setReminderTime] = useState('')
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const [assignee, setAssignee] = useState(me?.user.id ?? '')
  const [reason, setReason] = useState('')
  const action = params.get('action')
  const closed = item && ['done', 'cancelled', 'failed'].includes(item.task.status)
  const back = () => void navigate('/comms/tasks')
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!ref || !due) return
    const dueDate = new Date(due).toISOString()
    const remindAt = reminder ? new Date(reminderTime || due).toISOString() : null
    const saved = await write.mutateAsync(isNew
      ? { create: { title, dueDate, remindAt, assigneeUserId: assignee, clientReference: ref } }
      : { id: taskId!, change: { action: 'reschedule', dueDate, remindAt,
          ...(reason ? { reason } : {}) } })
    setParams(previous => { const next = new URLSearchParams(previous); next.delete('action'); return next })
    void navigate(clientTaskPath(saved.task.id), { replace: true })
  }
  const finish = async (nextAction: 'complete' | 'cancel') => {
    await write.mutateAsync({ id: taskId!, change: { action: nextAction, ...(reason ? { reason } : {}) } })
    setParams(previous => { const next = new URLSearchParams(previous); next.delete('action'); return next })
  }
  const editing = isNew || action === 'reschedule'
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={isNew ? t('tasks.add') : item?.task.title ?? t('tasks.title')} onBack={back} />
    <PageBody><div className="grid max-w-3xl gap-4">
      <p className="text-sm text-[color:var(--tx3)]">{t('tasks.timezone', { timezone })}</p>
      {ref ? <Link to={crmRecordPath({ ...ref, kind: 'objects' }, ref.recordId)}>
        {record.data?.record.displayName ?? item?.clientLabel ?? t('tasks.openRecord')}</Link> : null}
      {write.isError ? <Notice tone="danger">{t('tasks.saveFailed')}</Notice> : null}
      {isNew && !ref ? <p>{t('tasks.createHint')}</p> : null}
      {!isNew ? <QueryState query={taskQuery} loadingLabel={t('tasks.loading')} errorLabel={t('tasks.loadFailed')}>
        {() => item ? <div className="grid gap-2">
          <p>{t('tasks.assignee')}: {item.task.assigneeName}</p>
          <p>{t('tasks.due')}: {item.task.dueDate ? new Date(item.task.dueDate).toLocaleString() : '—'}</p>
          <p>{t('tasks.reminder')}: {item.task.remindAt ? new Date(item.task.remindAt).toLocaleString() : t('tasks.none')}</p>
          {closed ? <p>{t(item.task.status === 'done' ? 'tasks.completed' : 'tasks.cancelled')}</p> :
            !action ? <div className="flex flex-wrap gap-2">
              <button className="admin-button admin-button-primary"
                onClick={() => void finish('complete').catch(() => undefined)}>{t('tasks.done')}</button>
              <button className="admin-button admin-button-secondary" onClick={() => {
                setReason(''); setDue(localTime(item.task.dueDate)); setReminder(Boolean(item.task.remindAt))
                setReminderTime(localTime(item.task.remindAt))
                setParams(previous => { const next = new URLSearchParams(previous); next.set('action', 'reschedule'); return next })
              }}>{t('tasks.reschedule')}</button>
              <button className="admin-button admin-button-secondary" onClick={() => {
                setReason('')
                setParams(previous => { const next = new URLSearchParams(previous); next.set('action', 'cancel'); return next })
              }}>{t('tasks.cancel')}</button>
            </div> : null}
        </div> : null}
      </QueryState> : null}
      {editing && ref ? <form className="grid gap-4" onSubmit={event => void save(event).catch(() => undefined)}>
        {isNew ? <><FormField label={t('tasks.nextStep')}><Input required value={title}
          onChange={event => setTitle(event.target.value)} /></FormField>
          <RecipientBar agents={[]} users={people.data ?? []} token={token} closeAfterSelection
            label={t('tasks.assignee')} placeholder={t('tasks.choosePerson')}
            recipients={assignee ? [{ kind: 'user', id: assignee }] : []}
            onChange={rows => setAssignee(rows.at(-1)?.id ?? '')} /></> : null}
        <FormField label={t('tasks.newDate')}><Input required type="datetime-local" value={due}
          onChange={event => {
            setDue(event.target.value)
            if (!reminderTime) setReminderTime(event.target.value)
          }} /></FormField>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={reminder}
          onChange={event => setReminder(event.target.checked)} />{t('tasks.remindOnDate')}</label>
        {reminder ? <FormField label={t('tasks.reminderTime')}><Input required type="datetime-local"
          value={reminderTime || due} onChange={event => setReminderTime(event.target.value)} /></FormField> : null}
        {!isNew ? <FormField label={t('tasks.reason')}><Textarea value={reason}
          onChange={event => setReason(event.target.value)} /></FormField> : null}
        <button className="admin-button admin-button-primary justify-self-start" disabled={write.isPending || !assignee}>
          {t(isNew ? 'tasks.add' : 'tasks.saveDate')}</button>
      </form> : action === 'cancel' && item && !closed ? <div className="grid gap-3">
        <FormField label={t('tasks.reason')}><Textarea value={reason} onChange={event => setReason(event.target.value)} /></FormField>
        <button className="admin-button admin-button-primary justify-self-start" disabled={write.isPending}
          onClick={() => void finish('cancel').catch(() => undefined)}>{t('tasks.confirmCancel')}</button>
      </div> : null}
      {item?.history.length ? <section className="grid gap-2"><h2>{t('tasks.history')}</h2>
        {item.history.filter(event => ['created', 'schedule_changed', 'status_changed'].includes(event.eventType)).map(event =>
          <div key={event.id} className="border-t border-[color:var(--border)] py-2 text-sm">
            <p>{t(`tasks.events.${event.eventType}`)} · {new Date(event.createdAt).toLocaleString()}</p>
            {event.payload.from && typeof event.payload.from === 'object' && 'dueDate' in event.payload.from
              ? <p>{t('tasks.due')}: {new Date(String((event.payload.from as { dueDate: string }).dueDate)).toLocaleString()} →</p> : null}
            {event.payload.to && typeof event.payload.to === 'object' && 'dueDate' in event.payload.to
              ? <p>{t('tasks.due')}: {new Date(String((event.payload.to as { dueDate: string }).dueDate)).toLocaleString()}</p> : null}
            {typeof event.payload.to === 'string' ? <p>{t(`tasks.status.${event.payload.to}`, { defaultValue: event.payload.to })}</p> : null}
            {typeof event.payload.reason === 'string' ? <p>{event.payload.reason}</p> : null}
          </div>)}
      </section> : null}
    </div></PageBody>
  </div>
}
