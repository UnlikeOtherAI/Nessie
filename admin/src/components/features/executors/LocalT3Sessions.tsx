import { useTranslation } from 'react-i18next'
import type { T3SessionList } from '@nessie/schemas'
import { useLocalT3Sessions } from '../../../facades/executors/local-t3-sessions'
import { useNow } from '../../../hooks/useNow'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { partitionT3Sessions } from '../../../lib/recent-t3-sessions'
import { localT3SessionPath } from '../dev/T3SessionRow'
import { T3PartitionedSessionList } from '../dev/T3SessionList'
import { Switch } from '../../primitives/Switch'

const SessionRows = ({ list, now }: { list: T3SessionList; now: number }) => {
  const { t } = useTranslation('executors')
  const navigate = useOpenRoute()
  const { snapshot } = list
  const paused = list.available ? null
    : <p role="status" className="text-sm text-[color:var(--tx2)]">{t('localT3.paused')}</p>
  if (!snapshot?.rows.length) {
    return paused ?? (
      <p role="status" className="text-sm text-[color:var(--tx2)]">
        {snapshot ? t('localT3.empty') : t('localT3.waiting')}
      </p>
    )
  }
  const partition = partitionT3Sessions([list], now)
  return (
    <>
      {paused}
      <T3PartitionedSessionList
        partition={partition}
        now={now}
        untitled={t('localT3.untitled')}
        onOpenSession={item => void navigate(localT3SessionPath(item.executorId, item.id))}
      />
      {snapshot.more ? <p className="text-sm text-[color:var(--tx2)]">{t('localT3.more')}</p> : null}
    </>
  )
}

export const SessionReadError = ({ onRetry }: { onRetry: () => void }) => {
  const { t } = useTranslation('executors')
  return (
    <div role="alert" className="flex items-center gap-3">
      {t('sessions.error')}
      <button className="admin-button admin-button-secondary" type="button"
        onClick={onRetry}>{t('catalog.t3.retry')}</button>
    </div>
  )
}

export const LocalT3Sessions = ({ executorId }: { executorId?: string }) => {
  const { t } = useTranslation('executors')
  const navigate = useOpenRoute()
  const now = useNow(15_000)
  const { query, readOnly, update } = useLocalT3Sessions(executorId)
  if (query.isPending) return executorId ? <p role="status">{t('sessions.loading')}</p> : null
  const error = query.isError ? <SessionReadError onRetry={() => void query.refetch()} /> : null
  if (!query.data?.length) return error
  if (!executorId) {
    const activeLists = query.data.filter(
      list => list.enabled && !list.serviceOnly && list.snapshot?.rows.length,
    )
    if (!activeLists.length) return error
    const partition = partitionT3Sessions(activeLists, now)
    return (
      <section className="grid min-w-0 gap-2" data-nessie-private="t3-sessions">
        {error}
        <T3PartitionedSessionList
          partition={partition}
          now={now}
          untitled={t('localT3.untitled')}
          onOpenSession={item => void navigate(localT3SessionPath(item.executorId, item.id))}
        />
      </section>
    )
  }
  return query.data.map(list => (
    <section className="grid min-w-0 gap-2" key={list.executorId} data-nessie-private="t3-sessions">
      {error}
      <Switch
        label={t('localT3.show')}
        checked={update.isPending ? update.variables : list.enabled}
        disabled={readOnly || update.isPending || (list.serviceOnly && !list.enabled)}
        onChange={enabled => update.mutate(enabled)}
        rowContent={
          <span className="grid gap-1">
            <span className="font-medium">{t('localT3.show')}</span>
            <span className="text-sm text-[color:var(--tx2)]">{t(list.serviceOnly ? 'localT3.serviceOnly' : 'localT3.hint')}</span>
          </span>
        }
      />
      {update.isError ? <p role="alert">{t('localT3.error')}</p> : null}
      {list.enabled && !list.serviceOnly && !(update.isPending && !update.variables)
        && (!query.isError || list.snapshot?.rows.length)
        ? <SessionRows list={list} now={now} /> : null}
    </section>
  ))
}
