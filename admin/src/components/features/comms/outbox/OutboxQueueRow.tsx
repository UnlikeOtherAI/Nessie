import { useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Icon } from '../../../primitives/icons'
import { fullDateLabel, queueDateLabel } from '../inbox-format'
import {
  outboxItemCanQuickSend,
  outboxItemCanQuickSkip,
  outboxItemHasTracking,
  outboxItemIsRewriting,
  type OutboxItem,
} from '../../../../facades/comms/outbox-model'
import { commsEmailPlainText } from '../comms-email-body'

const ACTION_WIDTH = 72

/**
 * One Outbox row in Apple Mail style: no leading avatar/icon, uniform body
 * font size across recipient (bold), subject, and 2-line plain-text preview,
 * time shown only when scheduled, a vertical line of tiny status icons on the
 * right (orange refresh while rewriting, eye when seen, line chart when
 * tracked, revision number), and the chevron furthest right. Swiping left
 * reveals Skip and Send quick actions.
 */
export const OutboxQueueRow = ({
  busy = false,
  exiting = false,
  item,
  now,
  onQuickSend,
  onQuickSkip,
  selected,
  to,
}: {
  busy?: boolean
  exiting?: boolean
  item: OutboxItem
  now: number
  onQuickSend?: ((item: OutboxItem) => void) | undefined
  onQuickSkip?: ((item: OutboxItem) => void) | undefined
  selected: boolean
  to: string
}) => {
  const { t, i18n } = useTranslation('commsOutbox')
  const title = item.recipient.business ?? item.recipient.name
  const subject = item.channel === 'email' ? (item.message.subject?.trim() ?? '') : ''
  const bodyPreview = commsEmailPlainText(item.message.body)
  const scheduledAt = item.status === 'scheduled' ? item.scheduled?.at : undefined
  const rewriting = outboxItemIsRewriting(item)
  const tracked = outboxItemHasTracking(item)
  const version = item.contentVersion ?? 1
  const canSkip = Boolean(onQuickSkip) && outboxItemCanQuickSkip(item)
  const canSend = Boolean(onQuickSend) && outboxItemCanQuickSend(item)
  const actionCount = Number(canSkip) + Number(canSend)
  const maxReveal = actionCount * ACTION_WIDTH

  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const dragStart = useRef<{ x: number; y: number; base: number; moved: boolean } | null>(null)

  const onPointerDown = (event: PointerEvent<HTMLAnchorElement>) => {
    if (maxReveal === 0 || event.button !== 0) return
    dragStart.current = { x: event.clientX, y: event.clientY, base: offset, moved: false }
  }

  const onPointerMove = (event: PointerEvent<HTMLAnchorElement>) => {
    const start = dragStart.current
    if (!start || maxReveal === 0) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!start.moved && Math.abs(dx) < 8) return
    if (!start.moved && Math.abs(dy) > Math.abs(dx)) {
      dragStart.current = null
      return
    }
    if (!start.moved) {
      start.moved = true
      setDragging(true)
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    const next = Math.min(0, Math.max(-maxReveal, start.base + dx))
    setOffset(next)
  }

  const finishDrag = () => {
    const start = dragStart.current
    dragStart.current = null
    if (!start?.moved) return
    setDragging(false)
    setOffset((current) => (current < -maxReveal / 2 ? -maxReveal : 0))
  }

  return (
    <div
      className="outbox-row-shell"
      data-exiting={exiting ? 'true' : 'false'}
      data-outbox-item-id={item.id}
    >
      {actionCount > 0 ? (
        <div
          aria-hidden={!(offset < 0 || dragging)}
          className="outbox-row-actions"
          data-revealed={offset < 0 || dragging ? 'true' : 'false'}
        >
          {canSkip ? (
            <button
              aria-label={t('actions.skip')}
              className="outbox-row-action outbox-row-action-skip"
              disabled={busy}
              onClick={() => {
                setOffset(0)
                onQuickSkip?.(item)
              }}
              tabIndex={offset < 0 || dragging ? 0 : -1}
              type="button"
            >
              <Icon name="x" size="sm" />
              <span>{t('actions.skip')}</span>
            </button>
          ) : null}
          {canSend ? (
            <button
              aria-label={t('actions.sendQuick')}
              className="outbox-row-action outbox-row-action-send"
              disabled={busy}
              onClick={() => {
                setOffset(0)
                onQuickSend?.(item)
              }}
              tabIndex={offset < 0 || dragging ? 0 : -1}
              type="button"
            >
              <Icon name="rocket" size="sm" />
              <span>{t('actions.sendQuick')}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      <Link
        aria-current={selected ? 'page' : undefined}
        className="outbox-row-surface"
        onClick={(event) => {
          if (offset !== 0) {
            event.preventDefault()
            setOffset(0)
          }
        }}
        onPointerCancel={finishDrag}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        style={{
          transform: offset !== 0 ? `translateX(${offset}px)` : undefined,
          transition: dragging ? 'none' : 'transform 180ms ease',
        }}
        to={to}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2 text-sm leading-5">
            <span className="min-w-0 flex-1 truncate font-semibold text-[color:var(--tx)]">
              {title}
            </span>
            {scheduledAt ? (
              <time
                className="shrink-0 text-xs tabular-nums text-[color:var(--tx3)]"
                dateTime={scheduledAt}
                title={fullDateLabel(scheduledAt, i18n.language)}
              >
                {queueDateLabel(scheduledAt, i18n.language, new Date(now))}
              </time>
            ) : null}
          </span>
          {subject ? (
            <span className="block min-w-0 truncate text-sm leading-5 text-[color:var(--tx)]">
              {subject}
            </span>
          ) : null}
          {bodyPreview ? (
            <span className="line-clamp-2 min-w-0 text-sm leading-5 text-[color:var(--tx2)]">
              {bodyPreview}
            </span>
          ) : null}
        </span>

        <span
          aria-label={t('row.indicators')}
          className="outbox-row-indicators"
          data-testid="outbox-row-indicators"
        >
          {rewriting ? (
            <span className="outbox-row-rewriting" data-indicator="rewriting" title={t('row.rewriting')}>
              <Icon name="refresh" size="xs" />
            </span>
          ) : null}
          {item.seen ? (
            <span data-indicator="seen" title={t('row.seen')}>
              <Icon name="eye" size="xs" />
            </span>
          ) : null}
          {tracked ? (
            <span
              className={item.firstOpenedAt ? 'outbox-row-opened' : undefined}
              data-indicator="tracking"
              title={item.firstOpenedAt ? t('tracking.imageLoaded') : t('row.tracked')}
            >
              <Icon name="telemetry" size="xs" />
            </span>
          ) : null}
          <span className="outbox-row-rev" data-indicator="revision" title={t('history.version', { version })}>
            {`v${version}`}
          </span>
        </span>

        <span aria-hidden="true" className="shrink-0 text-[color:var(--tx3)]">
          <Icon name="chevronRight" size="xs" />
        </span>
      </Link>
    </div>
  )
}
