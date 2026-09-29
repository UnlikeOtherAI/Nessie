import { useLayoutEffect, useRef, useState } from 'react'
import { Check, CircleAlert, Clock, Ellipsis, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CommsMessage } from '@nessie/schemas'

import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { fullDateLabel } from './inbox-format'

/**
 * A long body shows twelve lines and a Show more; the text keeps its breaks
 * and wraps anywhere, so an unbroken link stays inside the bubble.
 */
const MessageBody = ({ body }: { body: string }) => {
  const { t } = useTranslation('comms')
  const text = useRef<HTMLParagraphElement | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  useLayoutEffect(() => {
    const element = text.current
    if (!element || expanded) return undefined
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [body, expanded])
  return (
    <>
      <p className="comms-bubble-body" data-clamped={expanded ? undefined : 'true'} ref={text}>{body}</p>
      {overflows || expanded ? (
        <button className="comms-text-button" onClick={() => setExpanded((value) => !value)} type="button">
          {expanded ? t('timeline.showLess') : t('timeline.showMore')}
        </button>
      ) : null}
    </>
  )
}

/** An outbound message's delivery, as a glyph; the two that need a person spell it out. */
const Delivery = ({ state }: { state: NonNullable<CommsMessage['deliveryState']> }) => {
  const { t } = useTranslation('comms')
  if (state === 'delivery_unknown' || state === 'failed') {
    const unknown = state === 'delivery_unknown'
    const Glyph = unknown ? TriangleAlert : CircleAlert
    return (
      <span className={`comms-delivery ${unknown ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--danger-text)]'}`}>
        <Glyph aria-hidden="true" className="h-3 w-3" strokeWidth={2.2} />
        {unknown ? t('timeline.deliveryUnknown') : t('timeline.notSent')}
      </span>
    )
  }
  const Glyph = state === 'sent' ? Check : Clock
  const label = t(`reader.delivery.${state}`)
  return (
    <span className="comms-delivery text-[color:var(--tx3)]" title={label}>
      <Glyph aria-hidden="true" className="h-3 w-3" strokeWidth={2.2} />
      <span className="sr-only">{label}</span>
    </span>
  )
}

/**
 * One message in a timeline group (docs/plans/2026-09-28-comms/inbox.md §4):
 * the bubble, its full time as a title, and a ⋯ menu that appears on hover
 * and focus, and is always there on touch.
 */
export const CommsMessageBubble = ({ canUpdateState, message, onDisposition }: {
  canUpdateState: boolean
  message: CommsMessage
  onDisposition: (message: CommsMessage) => void
}) => {
  const { t, i18n } = useTranslation('comms')
  const menu = useContextMenu()
  const button = useRef<HTMLButtonElement | null>(null)
  const items: ContextMenuItem[] = []
  const disposable = canUpdateState && message.kind === 'inbound'
    && (message.replyDisposition === 'needs_reply' || message.replyDisposition === 'no_reply_needed')
  if (disposable) {
    items.push({
      kind: 'item', id: 'disposition',
      label: message.replyDisposition === 'no_reply_needed' ? t('timeline.needsReply') : t('reader.noReplyNeeded'),
      onSelect: () => onDisposition(message),
    })
  }
  items.push({
    kind: 'item', id: 'copy', label: t('timeline.copyText'),
    onSelect: () => void navigator.clipboard?.writeText(message.body),
  })
  const bubbleClass = message.kind === 'note' ? 'comms-note-body'
    : message.kind === 'outbound' ? 'comms-bubble comms-bubble-outbound' : 'comms-bubble comms-bubble-inbound'
  return (
    <div className={`comms-message flex min-w-0 items-center gap-1 ${message.kind === 'outbound' ? 'flex-row-reverse' : ''}`}>
      <article className={`min-w-0 ${bubbleClass}`} title={fullDateLabel(message.occurredAt, i18n.language)}>
        <MessageBody body={message.body} />
        {message.kind === 'inbound' && message.replyDisposition === 'no_reply_needed' ? (
          <div className="comms-bubble-footer text-[color:var(--tx3)]">{t('reader.noReplyNeeded')}</div>
        ) : null}
        {message.kind === 'outbound' && message.deliveryState ? (
          <div className="comms-bubble-footer justify-end"><Delivery state={message.deliveryState} /></div>
        ) : null}
      </article>
      <button
        aria-expanded={menu.anchor !== null}
        aria-haspopup="menu"
        aria-label={t('timeline.messageActions')}
        className="comms-icon-button comms-message-menu"
        onClick={(event) => menu.openFor(event.currentTarget)}
        ref={button}
        title={t('timeline.messageActions')}
        type="button"
      >
        <Ellipsis aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
      </button>
      <ContextMenu
        anchor={menu.anchor}
        items={items}
        label={t('timeline.messageActions')}
        onClose={menu.close}
        returnFocusRef={button}
      />
    </div>
  )
}
