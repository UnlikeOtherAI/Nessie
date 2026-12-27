import type { OutboxDeliveryFilter, OutboxSendAllInput, OutboxView, OutboxViewCounts } from '@nessie/schemas'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { getStoredJson, setStoredJson } from '../../../../lib/storage'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { useOptionalColumnFit } from '../../../../navigation/useOptionalColumnFit'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import type { EmailComposerMedia } from '../../../shared/email-composer/EmailComposer'
import {
  inboxColumnWidths, QUEUE_AND_READER_MIN, QUEUE_WIDTH, QUEUE_WIDTH_KEY, storedColumnWidth,
} from '../inbox-columns'
import { OutboxDoublePaperplaneIcon } from './OutboxDoublePaperplaneIcon'
import { OutboxFiltersDialog } from './OutboxFiltersDialog'
import { OutboxQueue } from './OutboxQueue'
import { OutboxReader, type OutboxReaderActions } from './OutboxReader'
import {
  outboxActiveFilterCount, outboxItemsIn, outboxOthersWaiting, outboxSendAllInput,
  type OutboxCriteria, type OutboxEmailSender, type OutboxItem, type OutboxRequest,
} from '../../../../facades/comms/outbox-model'

/**
 * Clients › Outbox: the list beside the open message where both fit, and one
 * of them at a time on a phone. Top bar carries the animated double-paperplane
 * Send All button (when To review or Scheduled is selected) and the graphical
 * filter button opening the filters sheet.
 */
export const OutboxScreen = ({
  actionsFor, busyId, counts, criteria, exitingIds, items, justSent, loading = false, media,
  nextPage, now, onBack, onChangeDelivery, onChangeRequest, onClearAllFilters, onClearLifecycle, onClearUnsent,
  onListRetry, onQuickSend, onQuickSkip, onSelectView, onSendAll, onToggleMine, problem,
  queueNotice, readerStatus, requests, selectedId, selectedItem, sendAllBusy = false, sendError,
  senders, signatureFor, stageLabel, totalCount, truncated = false,
}: {
  actionsFor: (item: OutboxItem) => OutboxReaderActions
  busyId?: string
  counts?: OutboxViewCounts | undefined
  criteria: OutboxCriteria
  exitingIds?: ReadonlySet<string> | undefined
  items: readonly OutboxItem[]
  justSent?: string
  loading?: boolean
  media?: EmailComposerMedia
  nextPage?: { busy: boolean; open: () => void } | undefined
  now: number
  onBack: () => void
  onChangeDelivery: (delivery: OutboxDeliveryFilter | undefined) => void
  onChangeRequest: (requestId: string | undefined) => void
  onClearAllFilters: () => void
  onClearLifecycle: () => void
  onClearUnsent: () => void
  onListRetry?: (() => void) | undefined
  onQuickSend?: ((item: OutboxItem) => void) | undefined
  onQuickSkip?: ((item: OutboxItem) => void) | undefined
  onSelectView: (view: OutboxView | null) => void
  onSendAll?: ((input: OutboxSendAllInput) => Promise<void>) | undefined
  onToggleMine: () => void
  problem?: string
  queueNotice?: { tone: 'info' | 'danger' | 'success'; text: string } | null
  readerStatus?: ReactNode
  requests: readonly OutboxRequest[]
  selectedId?: string
  selectedItem?: OutboxItem | undefined
  sendAllBusy?: boolean
  sendError?: unknown
  senders?: readonly OutboxEmailSender[]
  signatureFor?: (item: OutboxItem) => ReactNode
  stageLabel?: string | undefined
  totalCount?: number
  truncated?: boolean
}) => {
  const { t } = useTranslation('commsOutbox')
  const layout = useNavigationLayout()
  const columnFit = useOptionalColumnFit(QUEUE_AND_READER_MIN)
  const [queueWidth, setQueueWidth] = useState(() =>
    storedColumnWidth(getStoredJson(QUEUE_WIDTH_KEY), QUEUE_WIDTH.fallback))
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [confirmSendAll, setConfirmSendAll] = useState<OutboxSendAllInput | null>(null)
  const adjacentReader = layout === 'split' && columnFit.fits === true
  const widths = inboxColumnWidths({ available: columnFit.width ?? 0, context: null, queue: queueWidth })
  const selected = selectedItem
  const showQueue = !selectedId || adjacentReader
  const readerOnly = Boolean(selectedId && !adjacentReader)
  const othersWaiting = outboxOthersWaiting(selected, items, requests)
  const visibleRows = outboxItemsIn(items, criteria)
  const sendAllInput = outboxSendAllInput(items, criteria)
  const sendableCount = confirmSendAll?.confirmed.length ?? 0
  const showSendAll = !readerOnly && !criteria.allStatuses
    && (criteria.view === 'to_review' || criteria.view === 'scheduled')
  const activeFilters = outboxActiveFilterCount(criteria)

  const headerActions: PageHeaderAction[] = readerOnly ? [] : [
    {
      collapse: 'never',
      id: 'outbox-toolbar-controls',
      kind: 'custom',
      label: t('filters.open'),
      priority: 10,
      trailing: true,
      render: () => (
        <div className="flex items-center gap-1">
          {onSendAll ? (
            <button
              aria-hidden={!showSendAll}
              aria-label={t('sendAll.action')}
              className="outbox-send-all-btn admin-page-action admin-page-action-secondary"
              data-testid="outbox-send-all-button"
              data-visible={showSendAll ? 'true' : 'false'}
              disabled={!showSendAll || sendAllBusy || !sendAllInput}
              onClick={() => setConfirmSendAll(sendAllInput)}
              tabIndex={showSendAll ? 0 : -1}
              title={t('sendAll.action')}
              type="button"
            >
              <OutboxDoublePaperplaneIcon className="h-4 w-4" />
            </button>
          ) : null}
          <button
            aria-label={t('filters.open')}
            className={`admin-page-action relative inline-flex h-[var(--page-header-action-height)] w-[var(--page-header-action-height)] items-center justify-center ${
              activeFilters > 0 ? 'admin-page-action-selected' : 'admin-page-action-secondary'}`}
            data-testid="outbox-filters-button"
            onClick={() => setFiltersOpen(true)}
            title={t('filters.open')}
            type="button"
          >
            <Icon name="filter" size="sm" />
            {activeFilters > 0 ? (
              <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[color:var(--accent)]" />
            ) : null}
          </button>
        </div>
      ),
    },
  ]

  return (
    <div className="flex h-full min-h-0 w-full flex-col" ref={columnFit.ref}>
      <ScreenHeader
        actions={headerActions}
        backLabel={t('title')}
        onBack={readerOnly ? onBack : undefined}
        title={readerOnly ? t('reader.title') : t('title')}
      />
      {queueNotice && showQueue ? (
        <div className="shrink-0 border-b border-[color:var(--sep)] px-3 py-2">
          <Notice role="status" size="sm" tone={queueNotice.tone}>{queueNotice.text}</Notice>
        </div>
      ) : null}
      <div className="relative flex min-h-0 flex-1">
        {showQueue ? (
          <OutboxQueue
            busyId={busyId}
            counts={counts}
            criteria={criteria}
            exitingIds={exitingIds}
            firstTime={!loading && criteria.view === 'to_review' && !criteria.lifecycle && !criteria.unsent
              && !criteria.request && (totalCount ?? items.length) === 0}
            items={items}
            loading={loading}
            nextPage={nextPage}
            now={now}
            onClearLifecycle={onClearLifecycle}
            onClearRequest={() => onChangeRequest(undefined)}
            onClearUnsent={onClearUnsent}
            onListRetry={onListRetry}
            onQuickSend={onQuickSend}
            onQuickSkip={onQuickSkip}
            onSelectView={onSelectView}
            requestTitle={criteria.request
              ? (requests.find((entry) => entry.id === criteria.request)?.title
                ?? items.find((entry) => entry.requestId === criteria.request)?.requestTitle
                ?? undefined)
              : undefined}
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
        ) : readerStatus ? <div className="p-4">{readerStatus}</div> : adjacentReader && visibleRows.length > 0 ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('reader.select')}</div>
        ) : adjacentReader ? <div className="flex-1" /> : null}
      </div>

      <OutboxFiltersDialog
        criteria={criteria}
        onChangeDelivery={onChangeDelivery}
        onChangeRequest={onChangeRequest}
        onClearAll={onClearAllFilters}
        onClearLifecycle={onClearLifecycle}
        onClose={() => setFiltersOpen(false)}
        onToggleMine={onToggleMine}
        open={filtersOpen}
        requests={requests}
        stageLabel={stageLabel}
      />

      <ConfirmDialog
        body={t('sendAll.confirmBody', { count: sendableCount })}
        cancelLabel={t('schedule.cancel')}
        confirmLabel={t('sendAll.confirm')}
        onCancel={() => setConfirmSendAll(null)}
        onConfirm={() => {
          setConfirmSendAll(null)
          if (confirmSendAll) void onSendAll?.(confirmSendAll)
        }}
        open={Boolean(confirmSendAll)}
        pending={sendAllBusy}
        title={t('sendAll.confirmTitle', { count: sendableCount })}
      />
    </div>
  )
}
