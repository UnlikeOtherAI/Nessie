import { useTranslation } from 'react-i18next'
import { OUTBOX_UNSENT_VIEWS, OUTBOX_VIEWS, OutboxDeliveryFilterSchema } from '@nessie/schemas'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

import { ColumnEdgeResizer, type ColumnEdgeResize } from '../../../shared/ColumnEdgeResizer'
import { EmptyState } from '../../../shared/EmptyState'
import { FilterChipList } from '../FilterChipList'
import { ReplacementStageLink } from '../ReplacementStageLink'
import { OutboxQueueRow } from './OutboxQueueRow'
import {
  outboxItemPath, outboxItemsIn, outboxPath, type OutboxCriteria, type OutboxItem, type OutboxRequest, type OutboxView,
} from '../../../../facades/comms/outbox-model'

/**
 * The Outbox's list, in the Inbox queue's column: which list is on screen and
 * how many it holds, the request it is narrowed to as a chip that removes
 * itself, then the rows. Empty says what this list would hold, because the
 * next move differs: nothing to review means every message is answered;
 * nothing at all means no agent has prepared one yet.
 */
export const OutboxQueue = ({
  criteria, firstTime, items, loading = false, nextPage, now, onClearRequest, onToggleMine, onListRetry, requests,
    resize,
  selectedId, stageLabel, truncated = false,
}: {
  criteria: OutboxCriteria
  /** No agent has prepared anything for this reader yet. */
  firstTime: boolean
  loading?: boolean
  /** Widens the list back to every request. */
  onToggleMine?: (() => void) | undefined
  onClearRequest: () => void
  items: readonly OutboxItem[]
  now: number
  requests: readonly OutboxRequest[]
  resize?: ColumnEdgeResize
  selectedId?: string
  stageLabel?: string | undefined
  nextPage?: { busy: boolean; open: () => void } | undefined
  onListRetry?: (() => void) | undefined
  truncated?: boolean
}) => {
  const { t } = useTranslation('commsOutbox')
  const { t: comms } = useTranslation('comms')
  const navigate = useOpenRoute()
  const rows = outboxItemsIn(items, criteria)
  const request = requests.find((entry) => entry.id === criteria.request)
  // A request's name on every row says nothing once the list is that request.
  const titles = new Map(requests.map((entry) => [entry.id, entry.title]))
  const showRequest = !criteria.request && new Set(rows.map((item) => item.requestId)).size > 1
  const grouped = Boolean(criteria.lifecycle || criteria.unsent)
  const views = criteria.unsent ? OUTBOX_UNSENT_VIEWS : OUTBOX_VIEWS.filter(view => view !== 'skipped')
  return (
    <aside
      className={`relative flex h-full min-h-0 min-w-0 flex-col border-r border-[color:var(--sep)] bg-[color:var(--panel)] ${
        resize ? 'shrink-0' : 'w-full'}`}
      style={resize ? { width: resize.width } : undefined}
    >
      <div className="comms-queue-header flex h-11 shrink-0 items-center gap-2 border-b border-[color:var(--sep)] px-3">
        {grouped && <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          {criteria.unsent ? t('sales.unsent') : stageLabel ?? comms('navigation.lifecycle')}</span>}
        {grouped ? <select aria-label={t('sales.all')} className="min-w-0 max-w-[55%] text-sm" value={criteria.allStatuses ? '' : criteria.view}
          onChange={event => void navigate(outboxPath({ ...criteria, view: (event.target.value || 'to_review') as OutboxView,
            allStatuses: !event.target.value }))}>
          <option value="">{t('sales.all')}</option>
          {views.map(view => <option key={view} value={view}>{t(`views.${view}`)}</option>)}
        </select> : <span className="min-w-0 flex-1 truncate text-sm text-[color:var(--tx3)]">{t(`views.${criteria.view}`)}</span>}
        {onToggleMine && (
          <button aria-pressed={Boolean(criteria.mine)} className="admin-button admin-button-secondary admin-button-compact"
            onClick={onToggleMine} type="button">{comms('views.mine')}</button>
        )}
        {rows.length > 0 ? (
          <span className="shrink-0 text-xs tabular-nums text-[color:var(--tx3)]">
            {t('queue.count', { count: rows.length })}
          </span>
        ) : null}
      </div>
      {criteria.view === 'sent' && !criteria.allStatuses && (
        <label className="flex shrink-0 items-center gap-2 border-b border-[color:var(--sep)] px-3 py-2 text-sm">
          <span>{t('tracking.outcome')}</span>
          <select className="min-w-0 flex-1" value={criteria.delivery ?? ''}
            onChange={event => {
              const outcome = OutboxDeliveryFilterSchema.safeParse(event.target.value)
              void navigate(outboxPath({ ...criteria, delivery: outcome.success ? outcome.data : undefined }))
            }}>
            <option value="">{t('sales.all')}</option>
            {OutboxDeliveryFilterSchema.options.map(outcome => <option key={outcome} value={outcome}>
              {t(outcome === 'loaded' ? 'tracking.imageLoaded' : outcome === 'bounced' ? 'tracking.emailBounced'
                : outcome === 'failed' ? 'tracking.otherBounce' : `tracking.${outcome}`)}
            </option>)}
          </select>
        </label>
      )}
      {request || criteria.mine ? (
        <FilterChipList
          chips={[
            ...(request ? [{ key: 'request', label: t('queue.requestChip', { request: request.title }) }] : []),
            ...(criteria.mine ? [{ key: 'mine', label: comms('views.mine') }] : []),
          ]}
          className="shrink-0 border-b border-[color:var(--sep)] px-3 py-2"
          onRemove={(key) => key === 'mine' ? onToggleMine?.() : onClearRequest()}
        />
      ) : null}
      <div className="relative min-h-0 flex-1 overflow-y-auto" data-phone-root-scroll>
        {onListRetry && <p role="alert" className="m-3 text-sm">{t('queue.unavailable')}{' '}
          <button type="button" className="text-[color:var(--lnk)] underline" onClick={onListRetry}>{t('history.retry')}</button>
        </p>}
        {loading || (onListRetry && !rows.length) ? null : criteria.delivery && rows.length === 0 ? (
          <EmptyState className="m-3">{t('tracking.noMatches')}</EmptyState>
        ) : criteria.mine && rows.length === 0 ? (
          <EmptyState className="m-3">{t('empty.mine')}</EmptyState>
        ) : firstTime && criteria.view === 'to_review' && rows.length === 0 ? (
          <EmptyState className="m-3" title={t('empty.firstTitle')}>{t('empty.firstBody')}</EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState className="m-3">{criteria.lifecycle ? <>
            <span>{t('empty.lifecycle')}</span>{' '}
            <ReplacementStageLink stageKey={criteria.lifecycle}
              open={lifecycle => void navigate(outboxPath({ ...criteria, lifecycle }))} />
            <button className="text-[color:var(--lnk)] underline" type="button"
              onClick={() => void navigate(outboxPath({ view: criteria.view }))}>{t('empty.openQueue')}</button>
          </> : criteria.unsent && criteria.allStatuses ? t('empty.unsent') : t(`empty.${criteria.view}`)}</EmptyState>
        ) : rows.map((item) => (
          <OutboxQueueRow
            item={item}
            key={item.id}
            now={now}
            requestTitle={showRequest && item.requestId ? titles.get(item.requestId) : undefined}
            showStatus={Boolean(grouped && criteria.allStatuses)}
            selected={item.id === selectedId}
            to={outboxItemPath(item.id, criteria)}
          />
        ))}
        {nextPage ? <button className="admin-button admin-button-secondary m-3" disabled={nextPage.busy}
          type="button" onClick={nextPage.open}>{t('queue.more')}</button>
          : truncated ? <p className="px-3 py-3 text-xs text-[color:var(--tx3)]">{t('queue.truncated')}</p> : null}
      </div>
      {resize ? <ColumnEdgeResizer edge="end" label={t('queue.resize')} {...resize} /> : null}
    </aside>
  )
}
