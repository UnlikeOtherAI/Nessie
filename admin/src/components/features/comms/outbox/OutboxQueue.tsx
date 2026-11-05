import { useTranslation } from 'react-i18next'

import { ColumnEdgeResizer, type ColumnEdgeResize } from '../../../shared/ColumnEdgeResizer'
import { EmptyState } from '../../../shared/EmptyState'
import { FilterChipList } from '../FilterChipList'
import { OutboxQueueRow } from './OutboxQueueRow'
import {
  outboxItemPath, outboxItemsIn, type OutboxCriteria, type OutboxItem, type OutboxRequest,
} from './outbox-model'

/**
 * The Outbox's list, in the Inbox queue's column: which list is on screen and
 * how many it holds, the request it is narrowed to as a chip that removes
 * itself, then the rows. Empty says what this list would hold, because the
 * next move differs: nothing to review means every message is answered;
 * nothing at all means no agent has prepared one yet.
 */
export const OutboxQueue = ({ criteria, items, now, onClearRequest, requests, resize, selectedId, hasMore, onLoadMore,
  totalCount, hasAny }: {
  criteria: OutboxCriteria
  /** Widens the list back to every request. */
  onClearRequest: () => void
  items: readonly OutboxItem[]
  now: number
  requests: readonly OutboxRequest[]
  resize?: ColumnEdgeResize
  selectedId?: string
  hasMore?: boolean
  onLoadMore?: () => void
  totalCount?: number
  hasAny?: boolean
}) => {
  const { t } = useTranslation('commsOutbox')
  const rows = outboxItemsIn(items, criteria)
  const request = requests.find((entry) => entry.id === criteria.request)
  // A request's name on every row says nothing once the list is that request.
  const titles = new Map(requests.map((entry) => [entry.id, entry.title]))
  const showRequest = !criteria.request && new Set(rows.map((item) => item.requestId)).size > 1
  const firstTime = hasAny === undefined ? items.length === 0 : !hasAny
  return (
    <aside
      className={`relative flex h-full min-h-0 min-w-0 flex-col border-r border-[color:var(--sep)] bg-[color:var(--panel)] ${
        resize ? 'shrink-0' : 'w-full'}`}
      style={resize ? { width: resize.width } : undefined}
    >
      <div className="comms-queue-header flex h-11 shrink-0 items-center gap-2 border-b border-[color:var(--sep)] px-3">
        <span className="min-w-0 flex-1 truncate text-sm text-[color:var(--tx3)]">{t(`views.${criteria.view}`)}</span>
        {rows.length > 0 ? (
          <span className="shrink-0 text-xs tabular-nums text-[color:var(--tx3)]">
            {t('queue.count', { count: totalCount ?? rows.length })}
          </span>
        ) : null}
      </div>
      {request ? (
        <FilterChipList
          chips={[{ key: 'request', label: t('queue.requestChip', { request: request.title }) }]}
          className="shrink-0 border-b border-[color:var(--sep)] px-3 py-2"
          onRemove={onClearRequest}
        />
      ) : null}
      <div className="relative min-h-0 flex-1 overflow-y-auto" data-phone-root-scroll>
        {firstTime ? (
          <EmptyState className="m-3" title={t('empty.firstTitle')}>
            <p>{t('empty.firstBody')}</p><p className="mt-2">{t('empty.nextStep')}</p>
          </EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState className="m-3">{t(`empty.${criteria.view}`)}</EmptyState>
        ) : rows.map((item) => (
          <OutboxQueueRow
            item={item}
            key={item.id}
            now={now}
            requestTitle={showRequest ? titles.get(item.requestId) : undefined}
            selected={item.id === selectedId}
            to={outboxItemPath(item.id, criteria)}
          />
        ))}
        {hasMore ? (
          <button className="admin-button admin-button-secondary m-3" onClick={onLoadMore} type="button">{t('queue.loadMore')}</button>
        ) : null}
      </div>
      {resize ? <ColumnEdgeResizer edge="end" label={t('queue.resize')} {...resize} /> : null}
    </aside>
  )
}
