import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { ClientTaskReference } from '@nessie/schemas'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { clientTaskPath, useClientTasks, useClientTaskPeople, type ClientTaskItem } from '../../../../facades/comms/client-tasks'
import { DataTable } from '../../../shared/DataTable'
import { QueryState } from '../../../shared/QueryState'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { RecipientBar } from '../../../shared/RecipientBar'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'

export const clientTaskCreatePath = (reference: ClientTaskReference) =>
  `/comms/tasks/new?${new URLSearchParams(reference)}`

export const useClientTaskRows = (reference?: ClientTaskReference, enabled = true) => {
  const [params] = useSearchParams()
  return useClientTasks(new URLSearchParams({ assignee: params.get('assignee') ?? (reference ? 'all' : 'me'),
    state: params.get('state') ?? 'open',
    ...(reference ? { provider: reference.provider, objectId: reference.objectId, recordId: reference.recordId } : {}),
  }), enabled)
}

const overdue = ({ task }: ClientTaskItem) => Boolean(task.dueDate && new Date(task.dueDate) < new Date()
  && !['done', 'cancelled'].includes(task.status))

/** The same work list at its Clients home and beside the customer it concerns. */
export const ClientTaskList = ({ reference, rows }: { reference?: ClientTaskReference;
  rows: ReturnType<typeof useClientTaskRows> }) => {
  const { t } = useTranslation('commsCrm')
  const navigate = useOpenRoute()
  const { token } = useAuthSession()
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const assignee = params.get('assignee') ?? (reference ? 'all' : 'me')
  const state = params.get('state') ?? 'open'
  const people = useClientTaskPeople()
  const update = (key: string, value: string) => setParams(previous => {
    const next = new URLSearchParams(previous); next.set(key, value)
    for (const name of ['cursor', 'page', 'trail', 'direction', 'scope']) next.delete(name)
    return next
  }, { replace: true, state: location.state, flushSync: true })
  return <div className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-end gap-3">
      <FormField label={t('tasks.assignee')}>
        <Select value={assignee === 'me' || assignee === 'all' ? assignee : 'person'}
          onChange={event => update('assignee', event.target.value === 'person' ? 'all' : event.target.value)}>
          <option value="me">{t('tasks.mine')}</option><option value="all">{t('tasks.everyone')}</option>
          <option value="person" disabled>{t('tasks.person')}</option>
        </Select>
      </FormField>
      <div className="min-w-52 flex-1">
        <RecipientBar agents={[]} users={people.data ?? []} token={token}
          recipients={assignee === 'all' || assignee === 'me' ? [] : [{ id: assignee, kind: 'user' }]}
          label={t('tasks.person')} placeholder={t('tasks.choosePerson')} closeAfterSelection
          onChange={rows => update('assignee', rows.at(-1)?.id ?? 'all')} />
      </div>
      <FormField label={t('tasks.show')}><Select value={state} onChange={event => update('state', event.target.value)}>
        <option value="open">{t('tasks.open')}</option><option value="overdue">{t('tasks.overdue')}</option>
        <option value="history">{t('tasks.history')}</option>
      </Select></FormField>
      {reference ? <Link className="admin-button admin-button-primary" to={clientTaskCreatePath(reference)}>
        {t('tasks.add')}</Link> : null}
    </div>
    <QueryState query={rows.query} loadingLabel={t('tasks.loading')} errorLabel={t('tasks.loadFailed')}>
      {() => <DataTable expandable={false} label={t('tasks.title')} rows={rows.items}
        rowKey={item => item.task.id} onRowClick={item => void navigate(clientTaskPath(item.task.id))}
        empty={<p>{t(reference ? 'tasks.emptyRecord' : 'tasks.empty')}</p>}
        columns={[{ key: 'title', header: t('tasks.nextStep'), render: item => <div className="grid gap-1">
          <span>{item.task.title}</span><span className="text-sm text-[color:var(--tx3)]">{item.clientLabel}</span>
          <span className="text-xs sm:hidden">{item.task.assigneeName} · <span
            className={overdue(item) ? 'text-[color:var(--danger)]' : ''}>
            {new Date(item.task.dueDate!).toLocaleString()}</span></span>
        </div> }, { key: 'assignee', header: t('tasks.assignee'), secondary: true,
          render: item => item.task.assigneeName ?? t('tasks.person') },
        { key: 'due', header: t('tasks.due'), secondary: true,
          render: item => <span className={overdue(item) ? 'text-[color:var(--danger)]' : ''}>{item.task.dueDate ? new Date(item.task.dueDate).toLocaleString() : '—'}</span> }]} />}
    </QueryState>
    {!reference ? <p className="text-sm text-[color:var(--tx3)]">{t('tasks.createHint')}</p> : null}
  </div>
}
