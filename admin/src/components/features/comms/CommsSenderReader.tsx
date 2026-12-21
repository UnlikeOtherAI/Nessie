import { VirtualTranscript } from '../../primitives/VirtualTranscript'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsSenderMessage } from '@nessie/schemas'
import { QueryState } from '../../shared/QueryState'
import { useCommsSender, useSenderActivityReader } from '../../../facades/comms/senders'
import { useCommsEndpoints, useRetryCommsFiles } from '../../../facades/comms/hooks'
import { useThreadMessages } from '../../../facades/threads/hooks'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAttachmentViewer } from '../../shared/AttachmentViewer'
import { CommsAttachmentActionsContext } from './comms-attachment-actions'
import { useCommsSenderDraft } from './useCommsSenderDraft'
import { ProjectedThreadMessage } from '../channels/ProjectedThreadMessage'
import { CommsMessageGroup } from './CommsMessageGroup'
import { CommsSenderComposer } from './CommsSenderComposer'
import { CustomerIdentityTile } from './CustomerIdentityTile'
import { useCommsChatScroll } from './useCommsChatScroll'
import { fullDateLabel } from './inbox-format'

type SenderActivityPage = {
  messages: ThreadMessageRecord[]; hasEarlier: boolean; loading: boolean; error: boolean
  loadEarlier: () => Promise<unknown>
}

const CommsSenderActivity = ({ threadId, report, readNewest }: {
  readNewest: ReturnType<typeof useSenderActivityReader>
  threadId: string; report: (threadId: string, page: SenderActivityPage | null) => void
}) => {
  const { data, hasNextPage, isFetchingNextPage, isError, isRefetchError, fetchNextPage }
    = useThreadMessages(threadId, { readNewest })
  // A missing first page can mean that room access was withdrawn. Hide
  // its old projection until a successful refresh. A failed older cursor
  // still leaves the current page in place for retry.
  const snapshot = useMemo(() => ({
    messages: isRefetchError ? [] : data, hasEarlier: !isRefetchError && Boolean(hasNextPage),
    loading: isFetchingNextPage, error: isError,
    loadEarlier: () => fetchNextPage({ throwOnError: true }),
  }), [data, hasNextPage, isFetchingNextPage, isError, isRefetchError, fetchNextPage])
  useEffect(() => { report(threadId, snapshot) }, [report, snapshot, threadId])
  useEffect(() => () => report(threadId, null), [report, threadId])
  return null
}

export const CommsSenderReader = ({ anchorId, identityId, endpointId }: {
  anchorId: string; identityId: string; endpointId?: string
}) => {
  const { t, i18n } = useTranslation('comms')
  const query = useCommsSender(anchorId, identityId, endpointId)
  const endpoints = useCommsEndpoints()
  const detail = query.data?.pages[0]
  const readNewest = useSenderActivityReader(anchorId, identityId, endpointId, detail?.activities)
  const draft = useCommsSenderDraft(identityId, endpointId)
  const selected = draft.draft.selection.map((item) => item.id)
  const [activityPages, setActivityPages] = useState<Record<string, SenderActivityPage>>({})
  const reportActivity = useCallback((threadId: string, page: SenderActivityPage | null) => {
    setActivityPages((previous) => {
      if (page) return { ...previous, [threadId]: page }
      const next = { ...previous }; delete next[threadId]; return next
    })
  }, [])
  const { token } = useAuthSession()
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token)
  const retryFiles = useRetryCommsFiles()
  const [historyError, setHistoryError] = useState(false)
  const messages = useMemo(() => {
    const map = new Map<string, CommsSenderMessage>()
    for (const page of [...query.data?.pages ?? []].reverse()) {
      for (const message of page.messages) map.set(message.id, message)
    }
    return [...map.values()].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id))
  }, [query.data])
  const sources = useMemo(() => new Map(([...query.data?.pages ?? []].reverse()).flatMap((page) => page.sources)
    .map((source) => [source.id, source])), [query.data])
  const entries = useMemo(() => [
    ...messages.map((message) => ({ kind: 'email' as const, id: message.id, at: message.occurredAt, message })),
    ...Object.values(activityPages).flatMap((page) => page.messages).filter((message) => message.role !== 'system')
      .map((message) => ({ kind: 'agent' as const, id: message.id, at: message.createdAt, message })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)), [messages, activityPages])
  const { scroller, content, startPrepend, finishPrepend, onScroll, scrollToBottom }
    = useCommsChatScroll(identityId, entries)
  const toggle = (message: CommsSenderMessage, label: string, sourceEndpointId: string) => draft.setDraft({
    ...draft.draft,
    selection: selected.includes(message.id) ? draft.draft.selection.filter((item) => item.id !== message.id)
      : [...draft.draft.selection, { id: message.id, label, endpointId: sourceEndpointId }],
  })
  const loadEarlier = async () => {
    startPrepend()
    try {
      await Promise.all([
        ...(query.hasNextPage ? [query.fetchNextPage({ throwOnError: true })] : []),
        ...Object.values(activityPages).filter((page) => page.hasEarlier).map((page) => page.loadEarlier()),
      ])
      setHistoryError(false)
    } catch { setHistoryError(true) }
    finally { finishPrepend() }
  }
  const hasEarlier = query.hasNextPage || Object.values(activityPages).some((page) => page.hasEarlier)
  const loadingEarlier = query.isFetchingNextPage || Object.values(activityPages).some((page) => page.loading)
  const agentEndpointId = draft.draft.submitted?.agentEndpointId ?? draft.draft.selection[0]?.endpointId ?? endpointId
    ?? detail?.replyTargets.find((target) => target.endpointId === detail.sources[0]?.endpointId)?.endpointId
    ?? detail?.replyTargets[0]?.endpointId
  const name = detail?.sources[0]?.streams[0]?.customerAddress ?? ''
  return <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
    <QueryState loadingVariant="feed" errorLabel={t('reader.error')} loadingLabel={t('reader.loading')} query={query}>
      {() => detail ? <>
        {detail.activities.map((activity) => <CommsSenderActivity key={activity.threadId}
          threadId={activity.threadId} readNewest={readNewest} report={reportActivity} />)}
        <div className="comms-reader-header flex h-14 shrink-0 items-center gap-2 border-b border-[color:var(--sep)] px-[var(--page-gutter)]">
          <CustomerIdentityTile name={detail.sources[0]?.customerLabel ?? name}
            pictureUrl={detail.sources[0]?.pictureUrl} seed={detail.sources[0]?.customerSeed ?? identityId} size={32} />
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</h2>
          <span className="shrink-0 text-xs text-[color:var(--tx3)]">{t('sender.all', { count: detail.emailCount })}</span>
        </div>
        <div className="relative min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4" data-testid="sender-history"
          onScroll={onScroll} ref={scroller}>
          <div className="space-y-4" ref={content}>
            {hasEarlier ? <div className="text-center"><button className="admin-button admin-button-secondary admin-button-compact"
              disabled={loadingEarlier} onClick={() => void loadEarlier()} type="button">
              {t('reader.earlierMessages')}</button></div> : null}
            {historyError || Object.values(activityPages).some((page) => page.error) || retryFiles.isError
              ? <p role="alert">{t('reader.historyError')}</p> : null}
            <VirtualTranscript items={entries} scopeKey={`${anchorId}:${identityId}:${endpointId}`} gap={16}
              itemKey={(entry) => entry.id} renderItem={(entry) => {
              if (entry.kind === 'agent') return <ProjectedThreadMessage key={entry.id} message={entry.message} />
              const source = sources.get(entry.message.conversationId)
              if (!source) return null
              const stream = source.streams.find((item) => item.id === entry.message.streamId)
              const mailbox = endpoints.data?.endpoints.find((item) => item.id === stream?.endpointId)?.address ?? ''
              const inbound = source.permissions.canNote && entry.message.kind === 'inbound'
                && !entry.message.deletedByCustomer
              return <div data-email-message={entry.id} key={entry.id}>
                <div className="mb-1 flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-[color:var(--tx3)]">
                  {inbound ? <label className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input aria-label={t('sender.select', { subject: stream?.subject || source.topic })}
                      checked={selected.includes(entry.id)}
                      disabled={Boolean(draft.draft.submitted)}
                      onChange={() => toggle(entry.message,
                        `${fullDateLabel(entry.at, i18n.language)} · ${mailbox} · ${stream?.subject || source.topic}`,
                        stream!.endpointId)}
                      type="checkbox" />
                    <span>{stream?.subject || source.topic}</span>
                  </label> : <span>{stream?.subject || source.topic}</span>}
                  <span>{mailbox}</span><time dateTime={entry.at}>{fullDateLabel(entry.at, i18n.language)}</time>
                  <Link className="comms-text-button" to={`/comms/conversations/${source.id}`}>
                    {t('sender.openConversation')}</Link>
                </div>
                <CommsAttachmentActionsContext.Provider value={{ open: openAttachment,
                  retry: source.permissions.canManage ? (id) => retryFiles.mutate(id) : null,
                  retrying: retryFiles.isPending ? retryFiles.variables : null }}>
                  <CommsMessageGroup conversation={source} messages={[entry.message]}
                    onDisposition={() => undefined} readOnly />
                </CommsAttachmentActionsContext.Provider>
              </div>
            }} />
          </div>
        </div>
        <CommsSenderComposer anchorId={anchorId} detail={detail} draft={draft} endpointId={endpointId}
          agentEndpointId={agentEndpointId} onPrepared={scrollToBottom} />
        {attachmentViewer}
      </> : null}
    </QueryState>
  </section>
}
