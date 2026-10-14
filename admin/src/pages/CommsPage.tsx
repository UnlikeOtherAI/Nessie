import { useTeamContentContext } from '../providers/useTeamContentContext'
import { useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ColumnEdgeResizer } from '../components/shared/ColumnEdgeResizer'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { CommsQueue } from '../components/features/comms/CommsQueue'
import { CommsSenderReader } from '../components/features/comms/CommsSenderReader'
import { CommsReader } from '../components/features/comms/CommsReader'
import { CustomerContextPanel } from '../components/features/comms/CustomerContextPanel'
import {
  CUSTOMER_CONTEXT_WIDTH,
  CUSTOMER_CONTEXT_WIDTH_KEY,
  inboxColumnWidths,
  QUEUE_AND_READER_MIN,
  QUEUE_WIDTH,
  QUEUE_WIDTH_KEY,
  storedColumnWidth,
  THREE_COLUMN_MIN,
} from '../components/features/comms/inbox-columns'
import { useCommsEndpoints } from '../facades/comms/hooks'
import { useCommsRealtime } from '../facades/comms/realtime'
import { getStoredJson, setStoredJson } from '../lib/storage'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useOptionalColumnFit } from '../navigation/useOptionalColumnFit'
import { usePhoneNavigation } from '../layouts/admin-shell/PhoneNavigationProvider'

/**
 * The Inbox: the queue, the open conversation beside it when the page's own
 * allocation holds both readably, and the customer's context beside them only
 * when all three fit. A portrait tablet keeps its split shell but shows the
 * queue or the reader, each with a route Back
 * (docs/navigation/stacks-and-layout.md §5). The queue and the context are
 * drag-resizable and remember their widths (`inbox-columns.ts`).
 */
export const CommsPage = () => {
  useCommsRealtime()
  const { t } = useTranslation('comms')
  const { id } = useParams<{ id: string }>()
  const { pathname, search } = useLocation()
  const sender = new URLSearchParams(search).get('sender')
  const endpointId = new URLSearchParams(search).get('endpoint') ?? undefined
  const teamContent = useTeamContentContext()
  const layout = useNavigationLayout()
  const navigation = usePhoneNavigation()
  const columnFit = useOptionalColumnFit(QUEUE_AND_READER_MIN)
  const endpoints = useCommsEndpoints()
  const hasChannels = (endpoints.data?.endpoints.length ?? 0) > 0
  const [queueWidth, setQueueWidth] = useState(() =>
    storedColumnWidth(getStoredJson(QUEUE_WIDTH_KEY), QUEUE_WIDTH.fallback))
  const [contextWidth, setContextWidth] = useState(() =>
    storedColumnWidth(getStoredJson(CUSTOMER_CONTEXT_WIDTH_KEY), CUSTOMER_CONTEXT_WIDTH.fallback))
  const customerContextOpen = Boolean(id && pathname.endsWith('/client'))
  const adjacentReader = layout === 'split' && columnFit.fits === true
  const inlineCustomerContext = adjacentReader && (columnFit.width ?? 0) >= THREE_COLUMN_MIN
  const widths = inboxColumnWidths({
    available: columnFit.width ?? 0,
    context: customerContextOpen && inlineCustomerContext ? contextWidth : null,
    queue: queueWidth,
  })
  const showQueue = !id || adjacentReader
  const readerOnly = Boolean(id && !adjacentReader)
  if (customerContextOpen && !inlineCustomerContext && id) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col" ref={columnFit.ref}>
        <ScreenHeader
          backLabel={t('reader.title')}
          onBack={layout === 'split' ? () => navigation?.performRouteBack() : undefined}
          title={t('reader.customerDetails')}
        />
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <CustomerContextPanel conversationId={id} />
        </div>
      </div>
    )
  }
  return (
    <div className="flex h-full min-h-0 w-full flex-col" ref={columnFit.ref}>
      <ScreenHeader
        backLabel={t('navigation.inbox')}
        onBack={layout === 'split' && readerOnly ? () => navigation?.performRouteBack() : undefined}
        singleLayoutOnly={!readerOnly}
        title={id ? t('reader.title') : t('navigation.inbox')}
      />
      <div className="relative flex min-h-0 flex-1">
        {showQueue ? (
          <CommsQueue
            resize={adjacentReader ? {
              max: widths.queueMax,
              min: QUEUE_WIDTH.min,
              onResize: (next, commit) => {
                setQueueWidth(next)
                if (commit) setStoredJson(QUEUE_WIDTH_KEY, next)
              },
              width: widths.queue,
            } : undefined}
            selectedId={id}
          />
        ) : null}
        {/* "Select a conversation" beside a queue that explains why it has
            none would contradict it, so the reader's lane stays blank then. */}
        {id ? sender ? <CommsSenderReader anchorId={id} endpointId={endpointId} identityId={sender} key={`${teamContent.generation}:${sender}:${endpointId ?? ''}`} />
          : <CommsReader id={id} key={id} /> : adjacentReader && hasChannels ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('queue.selectConversation')}</div>
        ) : adjacentReader ? <div className="flex-1" /> : null}
        {customerContextOpen && id ? (
          <aside
            className="relative shrink-0 border-l border-[color:var(--sep)] bg-[color:var(--panel)]"
            style={{ width: widths.context ?? CUSTOMER_CONTEXT_WIDTH.min }}
          >
            <div className="h-full overflow-y-auto p-4">
              <Link
                className="admin-button admin-button-secondary admin-button-compact mb-3"
                to={`/comms/conversations/${encodeURIComponent(id)}${search}`}
              >
                {t('reader.closeCustomerDetails')}
              </Link>
              <CustomerContextPanel conversationId={id} />
            </div>
            {widths.context === null ? null : (
              <ColumnEdgeResizer
                edge="start"
                label={t('reader.resizeCustomerDetails')}
                max={widths.contextMax}
                min={CUSTOMER_CONTEXT_WIDTH.min}
                onResize={(next, commit) => {
                  setContextWidth(next)
                  if (commit) setStoredJson(CUSTOMER_CONTEXT_WIDTH_KEY, next)
                }}
                width={widths.context}
              />
            )}
          </aside>
        ) : null}
      </div>
    </div>
  )
}
