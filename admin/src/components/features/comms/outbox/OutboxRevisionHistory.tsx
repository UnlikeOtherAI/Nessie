import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutboxVersion, useOutboxVersions } from '../../../../facades/comms/outbox'
import type { OutboxItem } from './outbox-model'

const PreviousMessage = ({ id, version }: { id: string; version: number }) => {
  const { t } = useTranslation('commsOutbox')
  const entry = useOutboxVersion(id, version)
  if (entry.isError) return <button onClick={() => void entry.refetch()} type="button">{t('history.retry')}</button>
  if (!entry.data) return <p role="status">{t('history.loading')}</p>
  const message = entry.data
  return <div className="space-y-1 py-2">
    <p>{t('history.to', { address: message.to })}</p>
    {message.cc && <p>{t('history.cc', { address: message.cc })}</p>}
    {message.subject && <strong>{message.subject}</strong>}
    <p className="whitespace-pre-wrap">{message.body}</p>
  </div>
}

export const OutboxRevisionHistory = ({ item }: { item: OutboxItem }) => {
  const { t, i18n } = useTranslation('commsOutbox')
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<number>()
  const history = useOutboxVersions(item.id, item.contentVersion ?? 1, open)
  return <details className="text-sm" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer py-2 font-semibold">{t('history.title')}</summary>
    {open && history.isPending && <p role="status">{t('history.loading')}</p>}
    {open && history.data?.pages.flatMap(page => page.versions).map(entry =>
      <div key={entry.version}>
        <button aria-expanded={selected === entry.version} className="py-2" type="button"
          onClick={() => setSelected(selected === entry.version ? undefined : entry.version)}>
          {t('history.version', { version: entry.version })}
          {entry.authorKind === 'agent' && item.agent && ' · ' + item.agent.name}
          {entry.savedAt && ' · ' + new Date(entry.savedAt).toLocaleString(i18n.language)}
        </button>
        {selected === entry.version && <PreviousMessage id={item.id} version={entry.version} />}
      </div>)}
    {open && history.isError && <button onClick={() => void history.refetch()} type="button">{t('history.retry')}</button>}
    {open && history.hasNextPage && <button disabled={history.isFetchingNextPage}
      onClick={() => void history.fetchNextPage()} type="button">{t('history.older')}</button>}
  </details>
}
