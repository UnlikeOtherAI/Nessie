import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsSenderMessage } from '@nessie/schemas'
import { QueryState } from '../../shared/QueryState'
import { useCommsSender } from '../../../facades/comms/senders'
import { useCommsEndpoints } from '../../../facades/comms/hooks'
import { useThreadMessages, useThreadStream } from '../../../facades/threads/hooks'
import { ProjectedThreadMessage } from '../channels/ProjectedThreadMessage'
import { CommsMessageGroup } from './CommsMessageGroup'
import { CommsSenderComposer } from './CommsSenderComposer'
import { CustomerIdentityTile } from './CustomerIdentityTile'
import { useCommsChatScroll } from './useCommsChatScroll'
import { fullDateLabel } from './inbox-format'

export const CommsSenderReader = ({ anchorId, identityId, endpointId }: {
  anchorId: string; identityId: string; endpointId?: string
}) => {
  const { t, i18n } = useTranslation('comms')
  const query = useCommsSender(anchorId, identityId, endpointId)
  const endpoints = useCommsEndpoints()
  const detail = query.data?.pages[0]
  const activity = useThreadMessages(detail?.activity?.threadId)
  useThreadStream(detail?.activity?.threadId)
  const [selected, setSelected] = useState<string[]>([])
  const [historyError, setHistoryError] = useState(false)
  const messages = useMemo(() => {
    const map = new Map<string, CommsSenderMessage>()
    for (const page of [...query.data?.pages ?? []].reverse()) for (const message of page.messages) map.set(message.id, message)
    return [...map.values()].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id))
  }, [query.data])
  const sources = useMemo(() => new Map(([...query.data?.pages ?? []].reverse()).flatMap((page) => page.sources)
    .map((source) => [source.id, source])), [query.data])
  const entries = useMemo(() => [
    ...messages.map((message) => ({ kind: 'email' as const, id: message.id, at: message.occurredAt, message })),
    ...(activity.data ?? []).filter((message) => message.role !== 'system')
      .map((message) => ({ kind: 'agent' as const, id: message.id, at: message.createdAt, message })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)), [messages, activity.data])
  const { scroller, content, previousHeight, onScroll } = useCommsChatScroll(identityId, entries)
  const toggle = (id: string) => setSelected((previous) => previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id])
  const loadEarlier = async () => {
    if (scroller.current) previousHeight.current = scroller.current.scrollHeight
    try { await query.fetchNextPage(); setHistoryError(false) }
    catch { previousHeight.current = null; setHistoryError(true) }
  }
  const name = detail?.sources[0]?.streams[0]?.customerAddress ?? ''
  return <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
    <QueryState errorLabel={t('reader.error')} loadingLabel={t('reader.loading')} query={query}>
      {() => detail ? <>
        <div className="comms-reader-header flex h-14 shrink-0 items-center gap-2 border-b border-[color:var(--sep)] px-[var(--page-gutter)]">
          <CustomerIdentityTile name={name} seed={identityId} size={32} />
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</h1>
          <span className="shrink-0 text-xs text-[color:var(--tx3)]">{t('sender.all', { count: detail.emailCount })}</span>
        </div>
        <div className="relative min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4" data-testid="sender-history" onScroll={onScroll} ref={scroller}>
          <div className="space-y-4" ref={content}>
            {query.hasNextPage ? <div className="text-center"><button className="admin-button admin-button-secondary admin-button-compact"
              disabled={query.isFetchingNextPage} onClick={() => void loadEarlier()} type="button">{t('reader.earlierMessages')}</button></div> : null}
            {historyError || activity.isError ? <p role="alert">{t('reader.historyError')}</p> : null}
            {entries.map((entry) => {
              if (entry.kind === 'agent') return <ProjectedThreadMessage key={entry.id} message={entry.message} />
              const source = sources.get(entry.message.conversationId)
              if (!source) return null
              const stream = source.streams.find((item) => item.id === entry.message.streamId)
              const mailbox = endpoints.data?.endpoints.find((item) => item.id === stream?.endpointId)?.address ?? ''
              const inbound = source.permissions.canNote && entry.message.kind === 'inbound' && !entry.message.deletedByCustomer
              return <div data-email-message={entry.id} key={entry.id}>
                <div className="mb-1 flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-[color:var(--tx3)]">
                  {inbound ? <label className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input aria-label={t('sender.select', { subject: stream?.subject || source.topic })} checked={selected.includes(entry.id)}
                      onChange={() => toggle(entry.id)} type="checkbox" />
                    <span>{stream?.subject || source.topic}</span>
                  </label> : <span>{stream?.subject || source.topic}</span>}
                  <span>{mailbox}</span><time dateTime={entry.at}>{fullDateLabel(entry.at, i18n.language)}</time>
                  <Link className="comms-text-button" to={`/comms/conversations/${source.id}`}>{t('sender.openConversation')}</Link>
                </div>
                <CommsMessageGroup conversation={source} messages={[entry.message]} onDisposition={() => undefined} readOnly />
              </div>
            })}
          </div>
        </div>
        <CommsSenderComposer anchorId={anchorId} detail={detail} endpointId={endpointId} onClear={() => setSelected([])} selection={selected} onRemove={(id) => setSelected((items) => items.filter((item) => item !== id))}
          selectedMessages={selected.map((id) => {
            const message = messages.find((item) => item.id === id)
            const source = message ? sources.get(message.conversationId) : null
            return { id, label: source?.streams.find((stream) => stream.id === message?.streamId)?.subject || source?.topic || '' }
          })} />
      </> : null}
    </QueryState>
  </section>
}
