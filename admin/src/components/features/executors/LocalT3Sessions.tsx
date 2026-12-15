import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { T3SessionList } from '@nessie/schemas'
import { useLocalT3Sessions } from '../../../facades/executors/local-t3-sessions'
import { localThreadUrl } from '../../../lib/recent-t3-sessions'
import { isDesktopApp } from '../../../lib/desktop'
import { openExternalUrl } from '../../../lib/open-external-url'
import { Switch } from '../../primitives/Switch'

const PAGE = 10
const SessionRows = ({ list }: { list: T3SessionList }) => {
  const { t, i18n } = useTranslation('executors')
  const [limit, setLimit] = useState(PAGE)
  const { snapshot } = list
  if (!list.available || !snapshot || !snapshot.rows.length) return <p role="status" className="text-sm text-[color:var(--tx2)]">
    {!list.available ? t('localT3.paused') : !snapshot ? t('localT3.waiting') : t('localT3.empty')}
  </p>
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  return <>
    <ul className="divide-y divide-[color:var(--border)]">
      {snapshot.rows.slice(0, limit).map(row => {
        const url = localThreadUrl(snapshot.environmentId, row.id)
        const title = row.title || t('localT3.untitled')
        return <li key={row.id}>
          <a className="flex min-h-12 items-center justify-between gap-3 py-3 hover:underline"
            aria-label={t('localT3.open', { title })} href={url} target="_blank" rel="noopener noreferrer"
            onClick={event => {
              if (!isDesktopApp()) return
              event.preventDefault()
              void openExternalUrl(url)
            }}>
            <span className="min-w-0">
              <span className="block break-words font-medium">{title}</span>
              <span className="block text-sm text-[color:var(--tx2)]">
                {row.running ? t('catalog.t3.working') + ' · ' : ''}
                <time dateTime={row.updatedAt}>{date.format(new Date(row.updatedAt))}</time>
              </span>
            </span>
            <span aria-hidden="true" className="shrink-0 text-[color:var(--tx2)]">↗</span>
          </a>
        </li>
      })}
    </ul>
    {limit < snapshot.rows.length ? <button className="admin-button admin-button-secondary justify-self-start"
      type="button" onClick={() => setLimit(limit + PAGE)}>{t('catalog.more')}</button>
      : snapshot.more ? <p className="text-sm text-[color:var(--tx2)]">{t('localT3.more')}</p> : null}
  </>
}

export const LocalT3Sessions = ({ executorId }: { executorId?: string }) => {
  const { t } = useTranslation('executors')
  const { query, update } = useLocalT3Sessions(executorId)
  if (query.isError) return <div role="alert" className="flex items-center gap-3">
    {t('sessions.error')}
    <button className="admin-button admin-button-secondary" type="button"
      onClick={() => void query.refetch()}>{t('catalog.t3.retry')}</button>
  </div>
  if (query.isPending) return executorId ? <p role="status">{t('sessions.loading')}</p> : null
  return query.data.map(list => !executorId && !list.enabled ? null : (
    <section className="grid min-w-0 gap-2" key={list.executorId} data-nessie-private="t3-sessions">
      {executorId ? <Switch label={t('localT3.show')} checked={update.isPending ? update.variables : list.enabled}
        disabled={update.isPending || (list.serviceOnly && !list.enabled)}
        onChange={enabled => update.mutate(enabled)} rowContent={
          <span className="grid gap-1">
            <span className="font-medium">{t('localT3.show')}</span>
            <span className="text-sm text-[color:var(--tx2)]">{t(list.serviceOnly ? 'localT3.serviceOnly' : 'localT3.hint')}</span>
          </span>
        } /> : <h3 className="font-medium">{t('catalog.sources.t3')} · {list.label}</h3>}
      {update.isError ? <p role="alert">{t('localT3.error')}</p> : null}
      {list.enabled && !list.serviceOnly && !(update.isPending && !update.variables)
        ? <SessionRows list={list} /> : null}
    </section>
  ))
}
