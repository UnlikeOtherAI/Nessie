import { useT3HistoryScroll } from './useT3HistoryScroll'
import { useTranslation } from 'react-i18next'
import { Button } from '../../primitives/Button'
import { deferredWork } from './t3-local-history'
import { ExecutorSessionMarkdown as Markdown } from '../executors/ExecutorSessionMarkdown'
import type { T3RespondPayload } from './T3RuntimeRequestCard'
import { formatClockTime, T3TurnItemRow, type T3ProjectedTurnItemRow } from './T3TurnItemRow'

export type { T3ProjectedTurnItemRow }

export type T3LocalMessageItem = {
  id: string
  kind: 'user' | 'assistant' | 'tool' | 'status'
  text: string
  at: string | null
  steered?: boolean
  notifiedAgent?: string | null
}

export type T3RuntimeRequestSummary = {
  id: string
  kind: string
  status: string
}

export type T3SessionTimelineProps = {
  items: readonly T3ProjectedTurnItemRow[]
  hydratedItems: Readonly<Record<string, Record<string, unknown>>>
  runtimeRequests: readonly T3RuntimeRequestSummary[]
  fallbackMessages: readonly T3LocalMessageItem[]
  pendingSteers: readonly T3LocalMessageItem[]
  historyCursor?: string | null
  hasMoreHistory: boolean
  loadingEarlier: boolean
  historyError: string | null
  onLoadEarlier?: () => void
  onLoadItem?: (sourceThreadId: string, itemId: string) => Promise<void>
  onLoadWork?: (anchor: T3ProjectedTurnItemRow) => Promise<void>
  onRespond?: (payload: T3RespondPayload) => Promise<void>
  responding: boolean
  emptyMessage: string
  copiedId: string | null
  onCopy: (id: string, value: string) => void
}

export const T3SessionTimeline = ({
  items,
  hydratedItems,
  runtimeRequests,
  fallbackMessages,
  pendingSteers,
  historyCursor,
  hasMoreHistory,
  loadingEarlier,
  historyError,
  onLoadEarlier,
  onLoadItem,
  onLoadWork,
  onRespond,
  responding,
  emptyMessage,
  copiedId,
  onCopy,
}: T3SessionTimelineProps) => {
  const { t } = useTranslation('dev')
  const first = items[0]
  const { scrollProps, triggerEarlier } = useT3HistoryScroll<HTMLDivElement>(
    JSON.stringify([historyCursor, first?.sourceThreadId, first?.sourceItemId ?? fallbackMessages[0]?.id]),
    loadingEarlier, !!historyError, hasMoreHistory ? onLoadEarlier : undefined,
  )

  const pendingRequestIds = new Set(
    runtimeRequests.filter(req => req.status === 'pending').map(req => req.id),
  )

  const hasContent = items.length > 0 || fallbackMessages.length > 0 || pendingSteers.length > 0

  return (
    <div
      {...scrollProps}
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto [overflow-anchor:none] px-4 py-4"
      data-t3-timeline="true"
    >
      {hasMoreHistory && onLoadEarlier ? (
        <div className="flex justify-center pb-1">
          <Button compact disabled={loadingEarlier} onClick={triggerEarlier} data-t3-load-earlier="true">
            {t(loadingEarlier ? 'detail.loading' : 'detail.earlier')}
          </Button>
        </div>
      ) : null}

      {historyError ? (
        <div role="alert" className="rounded-xl border border-[color:var(--warning-border)] bg-[var(--warning-soft)] px-3 py-1.5 text-xs text-[color:var(--warning-text)]">
          {historyError}
        </div>
      ) : null}

      {!hasContent ? (
        <p className="text-sm text-[color:var(--tx3)]">{emptyMessage}</p>
      ) : items.length > 0 ? (
        items.map(row => {
          const key = `${row.sourceThreadId}:${row.sourceItemId}`
          return (
            <div key={key} data-t3-row="" className="flex shrink-0 flex-col gap-3">
              <T3TurnItemRow
                row={row}
                hydratedItem={hydratedItems[key]}
                pendingRequestIds={pendingRequestIds}
                copiedId={copiedId}
                onCopy={onCopy}
                onLoadItem={onLoadItem}
                onRespond={onRespond}
                responding={responding}
              />
              {deferredWork(row) && onLoadWork ? (
                <div>
                  <Button compact disabled={loadingEarlier} onClick={() => void onLoadWork(row)}>
                    {t('detail.loadWork')}
                  </Button>
                </div>
              ) : null}
            </div>
          )
        })
      ) : (
        fallbackMessages.map(item => (
          item.kind === 'user' ? (
            <div key={item.id} data-t3-row="" className="flex shrink-0 flex-col items-end gap-1">
              <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-[var(--panel-soft)] px-3.5 py-2.5 text-[14.5px] leading-relaxed text-[color:var(--tx)]">
                {item.text}
              </div>
              <div className="flex items-center gap-1.5 pr-1 text-[11px] text-[color:var(--tx3)]">
                {item.at ? <span>{formatClockTime(item.at)}</span> : null}
                <button
                  type="button"
                  onClick={() => onCopy(item.id, item.text)}
                  aria-label={t('t3Session.copyMessage')}
                  className="rounded px-1 text-[color:var(--tx3)] hover:bg-[var(--overlay-weak)] hover:text-[color:var(--tx2)]"
                >
                  {copiedId === item.id ? '✓' : t('t3Session.copy')}
                </button>
              </div>
            </div>
          ) : (
            <div key={item.id} data-t3-row="" className="flex shrink-0 flex-col gap-1.5">
              <div className="text-[14.5px] leading-relaxed text-[color:var(--tx)]">
                <Markdown text={item.text} />
              </div>
              <div className="flex items-center gap-3 text-[11px] text-[color:var(--tx3)]">
                {item.at ? <span>{formatClockTime(item.at)}</span> : null}
                <button
                  type="button"
                  onClick={() => onCopy(item.id, item.text)}
                  aria-label={t('t3Session.copyMessage')}
                  className="rounded px-1 text-[color:var(--tx3)] hover:bg-[var(--overlay-weak)] hover:text-[color:var(--tx2)]"
                >
                  {copiedId === item.id ? t('t3Session.copied') : t('t3Session.copy')}
                </button>
              </div>
            </div>
          )
        ))
      )}

      {pendingSteers.map(item => (
        <div key={item.id} data-t3-row="" className="flex shrink-0 flex-col items-end gap-1">
          <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-[var(--panel-soft)] px-3.5 py-2.5 text-[14.5px] leading-relaxed text-[color:var(--tx)]">
            {item.text}
          </div>
          <div className="flex items-center gap-1.5 pr-1 text-[11px] text-[color:var(--tx3)]">
            {item.steered ? <span>{t('t3Session.steering.steerTag')}</span> : null}
            {item.at ? <span>{formatClockTime(item.at)}</span> : null}
            {item.notifiedAgent ? (
              <span>{t('t3Session.steering.notified', { agent: item.notifiedAgent })}</span>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  )
}
