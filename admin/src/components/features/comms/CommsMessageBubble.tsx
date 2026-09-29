import { useLayoutEffect, useRef, useState } from 'react'
import { Check, CircleAlert, Clock, Ellipsis, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpointProvider, CommsMessage } from '@nessie/schemas'

import { Pill } from '../../primitives/Pill'
import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { fullDateLabel } from './inbox-format'
import { isMetaProvider, providerName } from './provider-names'

/** The Meta refusals a failed reply can carry, each with a sentence a person can act on. */
const DELIVERY_ERROR_CODES = new Set([
  'NEEDS_REAUTHORIZATION', 'WINDOW_CLOSED', 'RECIPIENT_UNAVAILABLE', 'RATE_LIMITED', 'PROVIDER_REJECTED',
])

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
 * What arrived beside the text, named rather than shown — Nessie holds labels,
 * not the files — so the pills send the reader to where the files are.
 */
const Attachments = ({ message, provider }: { message: CommsMessage; provider: CommsEndpointProvider }) => {
  const { t } = useTranslation('comms')
  if (message.attachments.length === 0) return null
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${message.body ? 'mt-2' : ''}`}>
      {message.attachments.map((attachment, index) => (
        // Attachments carry only a kind, so their position is what tells two photos apart.
        <Pill key={`${attachment.kind}-${index}`} radius="chip" size="sm" uppercase={false}>
          {t(`attachments.${attachment.kind}`)}
        </Pill>
      ))}
      {isMetaProvider(provider) ? (
        <span className="text-xs text-[color:var(--tx3)]">
          {t('attachments.openToView', { provider: providerName(t, provider) })}
        </span>
      ) : null}
    </div>
  )
}

/**
 * One message in a timeline group (docs/plans/2026-09-28-comms/inbox.md §4):
 * the bubble, its full time as a title, and a ⋯ menu that appears on hover
 * and focus, and is always there on touch. A message its customer unsent
 * keeps its place and loses its words; a failed reply says why, when the
 * provider said.
 */
export const CommsMessageBubble = ({ canUpdateState, message, onDisposition, provider }: {
  canUpdateState: boolean
  message: CommsMessage
  onDisposition: (message: CommsMessage) => void
  provider: CommsEndpointProvider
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
  if (message.body && !message.deletedByCustomer) {
    items.push({
      kind: 'item', id: 'copy', label: t('timeline.copyText'),
      onSelect: () => void navigator.clipboard?.writeText(message.body),
    })
  }
  const failureSentence = message.deliveryState === 'failed' && message.deliveryErrorCode
    && DELIVERY_ERROR_CODES.has(message.deliveryErrorCode)
    ? t(`messages.deliveryError.${message.deliveryErrorCode}`, { provider: providerName(t, provider) })
    : null
  const bubbleClass = message.kind === 'note' ? 'comms-note-body'
    : message.kind === 'outbound' ? 'comms-bubble comms-bubble-outbound' : 'comms-bubble comms-bubble-inbound'
  return (
    <div className={`comms-message flex min-w-0 items-center gap-1 ${message.kind === 'outbound' ? 'flex-row-reverse' : ''}`}>
      <article className={`min-w-0 ${bubbleClass}`} title={fullDateLabel(message.occurredAt, i18n.language)}>
        {message.deletedByCustomer ? (
          <p className="text-sm italic text-[color:var(--tx3)]" data-message-state="unsent">{t('messages.unsent')}</p>
        ) : (
          <>
            {message.body ? <MessageBody body={message.body} /> : null}
            <Attachments message={message} provider={provider} />
          </>
        )}
        {message.kind === 'inbound' && message.replyDisposition === 'no_reply_needed' ? (
          <div className="comms-bubble-footer text-[color:var(--tx3)]">{t('reader.noReplyNeeded')}</div>
        ) : null}
        {message.kind === 'outbound' && message.deliveryState ? (
          <div className="comms-bubble-footer justify-end"><Delivery state={message.deliveryState} /></div>
        ) : null}
        {failureSentence ? (
          <div className="comms-bubble-footer text-[color:var(--danger-text)]">{failureSentence}</div>
        ) : null}
      </article>
      {items.length > 0 ? (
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
      ) : null}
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
