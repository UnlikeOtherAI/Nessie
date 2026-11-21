import { useTranslation } from 'react-i18next'
import { OUTBOX_VIEWS } from '@nessie/schemas'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

import { ColumnEdgeResizer, type ColumnEdgeResize } from '../../../shared/ColumnEdgeResizer'
import { EmptyState } from '../../../shared/EmptyState'
import { FilterChipList } from '../FilterChipList'
import { OutboxQueueRow } from './OutboxQueueRow'
import {
  outboxItemPath, outboxItemsIn, outboxPath, type OutboxCriteria, type OutboxItem, type OutboxRequest, type OutboxView,
} from './outbox-model'

/**
 * The Outbox's list, in the Inbox queue's column: which list is on screen and
 * how many it holds, the request it is narrowed to as a chip that removes
 * itself, then the rows. Empty says what this list would hold, because the
 * next move differs: nothing to review means every message is answered;
 * nothing at all means no agent has prepared one yet.
 */
export const OutboxQueue = ({
  criteria, firstTime, items, loading = false, now, onClearRequest, requests, resize, selectedId, truncated = false,
}: {
  criteria: OutboxCriteria
  /** No agent has prepared anything for this reader yet. */
  firstTime: boolean
  loading?: boolean
  /** Widens the list back to every request. */
  onClearRequest: () => void
  items: readonly OutboxItem[]
  now: number
  requests: readonly OutboxRequest[]
  resize?: ColumnEdgeResize
  selectedId?: string
  truncated?: boolean
}) => {
  const { t } = useTranslation('commsOutbox')
  const navigate = useOpenRoute()
  const rows = outboxItemsIn(items, criteria)
  const request = requests.find((entry) => entry.id === criteria.request)
  // A request's name on every row says nothing once the list is that request.
  const titles = new Map(requests.map((entry) => [entry.id, entry.title]))
  const showRequest = !criteria.request && new Set(rows.map((item) => item.requestId)).size > 1
  return (
    <aside
      className={`relative flex h-full min-h-0 min-w-0 flex-col border-r border-[color:var(--sep)] bg-[color:var(--panel)] ${
        resize ? 'shrink-0' : 'w-full'}`}
      style={resize ? { width: resize.width } : undefined}
    >
      <div className="comms-queue-header flex h-11 shrink-0 items-center gap-2 border-b border-[color:var(--sep)] px-3">
        {criteria.lifecycle ? <select aria-label={t('sales.all')} value={criteria.allStatuses ? '' : criteria.view}
          onChange={event => void navigate(outboxPath({ ...criteria, view: (event.target.value || 'to_review') as OutboxView,
            allStatuses: !event.target.value }))}>
          <option value="">{t('sales.all')}</option>
          {OUTBOX_VIEWS.filter(view => view !== 'skipped').map(view => <option key={view} value={view}>{t(`views.${view}`)}</option>)}
        </select> : <span className="min-w-0 flex-1 truncate text-sm text-[color:var(--tx3)]">{t(`views.${criteria.view}`)}</span>}
        {rows.length > 0 ? (
          <span className="shrink-0 text-xs tabular-nums text-[color:var(--tx3)]">
            {t('queue.count', { count: rows.length })}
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
        {loading ? null : firstTime ? (
          <EmptyState className="m-3" title={t('empty.firstTitle')}>{t('empty.firstBody')}</EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState className="m-3">{t(`empty.${criteria.view}`)}</EmptyState>
        ) : rows.map((item) => (
          <OutboxQueueRow
            item={item}
            key={item.id}
            now={now}
            requestTitle={showRequest && item.requestId ? titles.get(item.requestId) : undefined}
            selected={item.id === selectedId}
            to={outboxItemPath(item.id, criteria)}
          />
        ))}
        {truncated ? <p className="px-3 py-3 text-xs text-[color:var(--tx3)]">{t('queue.truncated')}</p> : null}
      </div>
      {resize ? <ColumnEdgeResizer edge="end" label={t('queue.resize')} {...resize} /> : null}
    </aside>
  )
}
