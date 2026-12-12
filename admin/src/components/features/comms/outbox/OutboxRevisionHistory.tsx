import { LoadMoreButton } from '../../../shared/LoadMoreButton'
import { useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'

import { useOutboxVersion, useOutboxVersions } from '../../../../facades/comms/outbox'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { Disclosure } from '../../../shared/Disclosure'
import type { OutboxItem } from '../../../../facades/comms/outbox-model'

const LoadError = ({ retry }: { retry: () => void }) => {
  const { t } = useTranslation('commsOutbox')
  return <div>
    <p role="alert">{t('history.failed')}</p>
    <button className="admin-button admin-button-secondary" onClick={retry} type="button">{t('history.retry')}</button>
  </div>
}

export const SavedWords = ({ message }: {
  message: { subject?: string | null; body: string; to?: string | null; cc?: string | null }
}) => {
  const { t } = useTranslation('commsOutbox')
  return <div className="space-y-1 break-words py-2">
    {message.to && <p>{t('history.to', { address: message.to })}</p>}
    {message.cc && <p>{t('history.cc', { address: message.cc })}</p>}
    {message.subject && <strong>{message.subject}</strong>}
    <p className="whitespace-pre-wrap">{message.body}</p>
  </div>
}

const PreviousMessage = ({ id, version }: { id: string; version: number }) => {
  const { t } = useTranslation('commsOutbox')
  const entry = useOutboxVersion(id, version)
  if (entry.isError) return <LoadError retry={() => void entry.refetch()} />
  if (!entry.data) return <p role="status">{t('history.loading')}</p>
  return <SavedWords message={entry.data} />
}

export const OutboxRevisionHistory = ({ item }: { item: OutboxItem }) => {
  const { t } = useTranslation('commsOutbox')
  const [open, setOpen] = useState(false)
  const rewriteNote = item.rewritten && item.sentBack && item.agent && (
    <div className="mb-2">
      <p>{t('notice.rewritten', { agent: item.agent.name })}</p>
      <blockquote className="mt-1 whitespace-pre-wrap break-words">{item.sentBack.note}</blockquote>
    </div>
  )
  const hasVersions = (item.contentVersion ?? 1) > 1 || item.status === 'sent'
    || item.status === 'sending' || item.status === 'scheduled'
  if (!rewriteNote && !hasVersions) return null
  return <section className="border-t border-[color:var(--sep)] px-[var(--page-gutter)] py-3 text-sm">
    <Disclosure label={t('history.title')} onOpenChange={setOpen} open={open}>
      {open && rewriteNote}
      {open && <VersionList item={item} />}
    </Disclosure>
  </section>
}

const VersionList = ({ item }: { item: OutboxItem }) => {
  const { t, i18n } = useTranslation('commsOutbox')
  const me = useOptionalAuthSession()?.me?.user
  const [selected, setSelected] = useState<number>()
  const history = useOutboxVersions(item)
  const accessLost = history.error instanceof ApiClientError && [401, 403, 404].includes(history.error.status)
  const versions = history.data?.pages.flatMap(page => page.versions)
  const author = (entry: { authorName?: string | null; authorKind: string | null; authorId: string | null }) => {
    if (entry.authorName) return entry.authorName
    if (entry.authorKind === 'agent') return item.agent && entry.authorId === item.agent.id ? item.agent.name : t('history.agent')
    if (entry.authorKind === 'person') return me && entry.authorId === me.id && me.displayName ? me.displayName : t('history.person')
    return t('history.unknownAuthor')
  }
  return <>
    {(history.isPending || history.isFetchingNextPage) && <p role="status">{t('history.loading')}</p>}
    {(!history.isError || (history.isFetchNextPageError && !accessLost)) && versions?.map(entry =>
      <div key={entry.version}>
        <button aria-expanded={selected === entry.version} className="py-2 text-start" type="button"
          onClick={() => setSelected(selected === entry.version ? undefined : entry.version)}>
          {t('history.version', { version: entry.version })} · {author(entry)} · {entry.savedAt
            ? <time dateTime={entry.savedAt}>{new Date(entry.savedAt).toLocaleString(i18n.language)}</time>
            : t('history.unknownTime')}
        </button>
        {selected === entry.version && <PreviousMessage id={item.id} version={entry.version} />}
      </div>)}
    {history.isError && <LoadError retry={() => void (history.isFetchNextPageError && !accessLost
      ? history.fetchNextPage() : history.refetch())} />}
    {!history.isError && <LoadMoreButton query={history}>{t('history.older')}</LoadMoreButton>}
  </>
}
