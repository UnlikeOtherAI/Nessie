import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { getStoredJson, setStoredJson } from '../../../../lib/storage'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { useOptionalColumnFit } from '../../../../navigation/useOptionalColumnFit'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import type { EmailComposerMedia } from '../../../shared/email-composer/EmailComposer'
import {
  inboxColumnWidths, QUEUE_AND_READER_MIN, QUEUE_WIDTH, QUEUE_WIDTH_KEY, storedColumnWidth,
} from '../inbox-columns'
import { OutboxQueue } from './OutboxQueue'
import { OutboxReader, type OutboxReaderActions } from './OutboxReader'
import {
  outboxItemsIn, type OutboxCriteria, type OutboxEmailSender, type OutboxItem, type OutboxRequest,
} from '../../../../facades/comms/outbox-model'

/**
 * Clients › Outbox: the list beside the open message where both fit, as the
 * Inbox lays out, and one of them at a time on a phone with Back to the list.
 * The queue shares the Inbox's remembered width, so moving between the two
 * never moves the reader.
 */
export const OutboxScreen = ({
  actionsFor, busyId, criteria, items, justSent, loading = false, media, now, onBack, onClearRequest, onToggleMine,
    problem, requests,
  selectedId, selectedItem, readerStatus, sendError, senders, signatureFor, stageLabel,
    totalCount, truncated = false, nextPage, onListRetry,
}: {
  actionsFor: (item: OutboxItem) => OutboxReaderActions
  /** The company signature a waiting email will leave with, under its body. */
  signatureFor?: (item: OutboxItem) => ReactNode
  /** The message an answer is on its way for; its buttons wait. */
  busyId?: string
  criteria: OutboxCriteria
  items: readonly OutboxItem[]
  justSent?: string
  /** The list has not answered yet. */
  loading?: boolean
  media?: EmailComposerMedia
  now: number
  /** Back from a message to its list, where the two do not fit side by side. */
  onBack: () => void
  onToggleMine?: (() => void) | undefined
  onClearRequest: () => void
  /** Why the last answer on the open message was refused. */
  problem?: string
  requests: readonly OutboxRequest[]
  selectedId?: string
  sendError?: unknown
  selectedItem?: OutboxItem | undefined
  readerStatus?: ReactNode
  stageLabel?: string | undefined
  nextPage?: { busy: boolean; open: () => void } | undefined
  onListRetry?: (() => void) | undefined
  senders?: readonly OutboxEmailSender[]
  /** How many items the reader has in every list; none at all is the first-time Outbox. */
  totalCount?: number
  /** The list holds more than one read returns. */
  truncated?: boolean
}) => {
  const { t } = useTranslation('commsOutbox')
  const layout = useNavigationLayout()
  const columnFit = useOptionalColumnFit(QUEUE_AND_READER_MIN)
  const [queueWidth, setQueueWidth] = useState(() =>
    storedColumnWidth(getStoredJson(QUEUE_WIDTH_KEY), QUEUE_WIDTH.fallback))
  const adjacentReader = layout === 'split' && columnFit.fits === true
  const widths = inboxColumnWidths({ available: columnFit.width ?? 0, context: null, queue: queueWidth })
  const selected = selectedItem
  const showQueue = !selectedId || adjacentReader
  const readerOnly = Boolean(selectedId && !adjacentReader)
  const othersWaiting = selected?.requestId
    ? outboxItemsIn(items, { view: 'to_review', request: selected.requestId }).filter((item) => item.id !== selected.id).length
    : 0
  return (
    <div className="flex h-full min-h-0 w-full flex-col" ref={columnFit.ref}>
      <ScreenHeader
        backLabel={t('title')}
        onBack={readerOnly ? onBack : undefined}
        title={readerOnly ? t('reader.title') : t('title')}
      />
      <div className="relative flex min-h-0 flex-1">
        {showQueue ? (
          <OutboxQueue
            criteria={criteria}
            firstTime={!loading && !criteria.lifecycle && !criteria.unsent && !criteria.request
              && (totalCount ?? items.length) === 0}
            items={items}
            loading={loading}
            nextPage={nextPage}
            onListRetry={onListRetry}
            now={now}
            onClearRequest={onClearRequest}
            onToggleMine={onToggleMine}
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
            stageLabel={stageLabel}
            truncated={truncated}
          />
        ) : null}
        {selected ? (
          <OutboxReader
            actions={actionsFor(selected)}
            busy={busyId === selected.id}
            item={selected}
            justSent={justSent}
            key={selected.id}
            media={media}
            now={now}
            othersWaiting={othersWaiting}
            problem={problem}
            sendError={sendError}
            senders={senders}
            signature={signatureFor?.(selected)}
          />
        ) : readerStatus ? <div className="p-4">{readerStatus}</div> : adjacentReader && outboxItemsIn(items, criteria).length > 0 ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('reader.select')}</div>
        ) : adjacentReader ? <div className="flex-1" /> : null}
      </div>
    </div>
  )
}
