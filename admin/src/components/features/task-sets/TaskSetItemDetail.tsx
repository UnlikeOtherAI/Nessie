import { useTranslation } from 'react-i18next'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { taskSetItemParams } from '../../../navigation/task-sets'
import { useTaskSetAction, useTaskSetItem } from '../../../facades/task-sets/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { TaskSetItemEditor } from './TaskSetItemEditor'
import { TaskSetStatus, taskSetDocumentPath, taskSetTimestamp, taskSetReason } from './presentation'

export const TaskSetItemDetail = ({ setId, itemId, editable }: {
  setId: string
  itemId: string
  editable: boolean
}) => {
  const { t } = useTranslation('taskSets')
  const [params] = useSearchParams()
  const { state } = useLocation()
  const query = useTaskSetItem(setId, itemId)
  const action = useTaskSetAction(setId)
  return <QueryState errorLabel={t('item.loadError')} loadingLabel={t('item.loading')} query={query}>
    {() => {
      const item = query.data
      if (!item) return null
      return <div className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TaskSetStatus status={item.status} />
          <span className="text-xs text-[color:var(--tx3)]">{t('item.updated', { date: taskSetTimestamp(item.statusChangedAt), count: item.attempts })}</span>
        </div>
        {item.sourceLocator ? <p className="text-sm text-[color:var(--tx2)]">{item.sourceLocator}</p> : null}
        {item.reason ? <FormError>{taskSetReason(item.reason)}</FormError> : null}
        <p className="whitespace-pre-wrap text-sm">{item.prompt}</p>
        {item.input != null ? <section className="grid gap-2">
          <h3 className="font-semibold">{t('item.input')}</h3>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-sm">
            {typeof item.input === 'string' ? item.input : JSON.stringify(item.input, null, 2)}
          </pre>
        </section> : null}
        {item.dependencies.length ? <section className="grid gap-2">
          <h3 className="font-semibold">{t('item.prerequisites')}</h3>
          {item.dependencies.map((id, index) => <Link className="text-sm text-[color:var(--accent)] underline"
            key={id} state={state} to={{ search: taskSetItemParams(params, id).toString() }}>
            {t('item.openPrerequisite', { number: index + 1 })}
          </Link>)}
        </section> : null}
        {item.result !== null ? <section className="grid gap-2">
          <h3 className="font-semibold">{t('item.result')}</h3>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-sm">{item.result}</pre>
        </section> : null}
        {item.outputPageId ? <Link className="text-sm text-[color:var(--accent)] underline" to={taskSetDocumentPath(item.outputPageId)}>
          {t('item.openResult')}
        </Link> : null}
        {editable && ['failed', 'blocked_dependency'].includes(item.status) ? <div className="flex flex-wrap gap-2">
          <button className="admin-button admin-button-primary" disabled={action.isPending}
            onClick={() => action.mutate({ action: 'retry', itemId })} type="button">{t('item.retry')}</button>
          <button className="admin-button admin-button-secondary" disabled={action.isPending}
            onClick={() => action.mutate({ action: 'skip', itemId })} type="button">{t('item.skip')}</button>
        </div> : null}
        <FormError>{action.error ? formErrorMessage(action.error, t('item.updateError')) : null}</FormError>
        {editable && ['pending', 'failed', 'blocked_dependency'].includes(item.status) ? <details>
          <summary className="cursor-pointer text-sm font-semibold">{t('item.edit')}</summary>
          <div className="pt-4"><TaskSetItemEditor key={item.id} item={item} onSaved={() => void query.refetch()} setId={setId} /></div>
        </details> : null}
      </div>
    }}
  </QueryState>
}
