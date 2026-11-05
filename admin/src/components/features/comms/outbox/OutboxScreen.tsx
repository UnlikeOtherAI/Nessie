import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { getStoredJson, setStoredJson } from '../../../../lib/storage'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { useOptionalColumnFit } from '../../../../navigation/useOptionalColumnFit'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import {
  inboxColumnWidths, QUEUE_AND_READER_MIN, QUEUE_WIDTH, QUEUE_WIDTH_KEY, storedColumnWidth,
} from '../inbox-columns'
import { OutboxQueue } from './OutboxQueue'
import { OutboxReader, type OutboxReaderActions } from './OutboxReader'
import { OutboxSentNotice } from './OutboxSentNotice'
import { outboxItemsIn, type OutboxCriteria, type OutboxItem, type OutboxRequest, type OutboxJustSent } from './outbox-model'

/** Whether "Why this message" starts open, remembered per browser. */
const BRIEF_OPEN_KEY = 'nessie.comms.outboxBriefOpen'

/**
 * Clients › Outbox: the list beside the open message where both fit, as the
 * Inbox lays out, and one of them at a time on a phone with Back to the list.
 * The queue shares the Inbox's remembered width, so moving between the two
 * never moves the reader.
 */
export const OutboxScreen = ({
  actionsFor, criteria, items, justSent, now, onBack, onClearRequest, requests, selectedId, onLoadMore, hasMore,
  totalCount, hasAny,
}: {
  actionsFor: (item: OutboxItem) => OutboxReaderActions
  criteria: OutboxCriteria
  items: readonly OutboxItem[]
  justSent?: OutboxJustSent
  now: number
  /** Back from a message to its list, where the two do not fit side by side. */
  onBack: () => void
  onClearRequest: () => void
  requests: readonly OutboxRequest[]
  selectedId?: string
  hasMore?: boolean
  onLoadMore?: () => void
  totalCount?: number
  hasAny?: boolean
}) => {
  const { t } = useTranslation('commsOutbox')
  const layout = useNavigationLayout()
  const columnFit = useOptionalColumnFit(QUEUE_AND_READER_MIN)
  const [queueWidth, setQueueWidth] = useState(() =>
    storedColumnWidth(getStoredJson(QUEUE_WIDTH_KEY), QUEUE_WIDTH.fallback))
  const [briefOpen, setBriefOpen] = useState(() => getStoredJson(BRIEF_OPEN_KEY) !== false)
  const toggleBrief = () => {
    setBriefOpen((open) => {
      setStoredJson(BRIEF_OPEN_KEY, !open)
      return !open
    })
  }
  const adjacentReader = layout === 'split' && columnFit.fits === true
  const widths = inboxColumnWidths({ available: columnFit.width ?? 0, context: null, queue: queueWidth })
  const selected = items.find((item) => item.id === selectedId)
  const showQueue = !selected || adjacentReader
  const readerOnly = Boolean(selected && !adjacentReader)
  const othersWaiting = selected?.requestWaiting !== undefined ? Math.max(0, selected.requestWaiting - 1) : selected
    ? outboxItemsIn(items, { view: 'to_review', request: selected.requestId }).filter((item) => item.id !== selected.id).length
    : 0
  return (
    <div className="flex h-full min-h-0 w-full flex-col" ref={columnFit.ref}>
      <ScreenHeader
        backLabel={t('title')}
        onBack={readerOnly ? onBack : undefined}
        title={readerOnly ? t('reader.title') : t('title')}
      />
      {!selected && justSent ? <div className="px-[var(--page-gutter)] py-2">
        <OutboxSentNotice receipt={justSent} />
      </div> : null}
      <div className="relative flex min-h-0 flex-1">
        {showQueue ? (
          <OutboxQueue
            criteria={criteria}
            items={items}
            now={now}
            onClearRequest={onClearRequest}
            requests={requests}
            resize={adjacentReader ? {
              max: widths.queueMax,
              min: QUEUE_WIDTH.min,
              onResize: (next, commit) => {
                setQueueWidth(next)
                if (commit) setStoredJson(QUEUE_WIDTH_KEY, next)
              },
              width: widths.queue,
            } : undefined}
            selectedId={selectedId}
            totalCount={totalCount}
            hasAny={hasAny}
            hasMore={hasMore}
            onLoadMore={onLoadMore}
          />
        ) : null}
        {selected ? (
          <OutboxReader
            actions={actionsFor(selected)}
            briefOpen={briefOpen}
            item={selected}
            justSent={justSent}
            key={selected.id}
            onToggleBrief={toggleBrief}
            othersWaiting={othersWaiting}
          />
        ) : adjacentReader && outboxItemsIn(items, criteria).length > 0 ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('reader.select')}</div>
        ) : adjacentReader ? <div className="flex-1" /> : null}
      </div>
    </div>
  )
}
