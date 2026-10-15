import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Ellipsis } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CommsConversationDetail, CommsEndpointProvider, CommsMessage } from '@nessie/schemas'

import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { CommsDeliveryTicks } from './CommsDeliveryTicks'
import { CommsMessageAttachments } from './CommsMessageAttachments'
import { fullDateLabel } from './inbox-format'
import { providerName } from './provider-names'
import { smsBillingFailure } from './sms-credit-recovery'
import { BillingRecoveryNotice } from '../billing/BillingRecoveryNotice'
import { useTranslateMessage } from '../../../facades/comms/translation'
import { translationSourceLanguageName } from './LanguagePicker'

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

/**
 * One message in a timeline group (docs/plans/2026-09-28-comms/inbox.md §4):
 * the bubble, its full time as a title, and a ⋯ menu that appears on hover
 * and focus, and is always there on touch. A message its customer unsent
 * keeps its place and loses its words; a failed reply says why, when the
 * provider said.
 */
export const CommsMessageBubble = ({
  canUpdateState,
  conversationId,
  message,
  onDisposition,
  provider,
  translation,
}: {
  canUpdateState: boolean
  conversationId: string
  message: CommsMessage
  onDisposition: (message: CommsMessage) => void
  provider: CommsEndpointProvider
  translation?: CommsConversationDetail['translation']
}) => {
  const { t, i18n } = useTranslation('comms')
  const { t: billingText } = useTranslation('billing')
  const menu = useContextMenu()
  const button = useRef<HTMLButtonElement | null>(null)
  const translated = useTranslateMessage(conversationId, message.id)
  const attemptedAutomatic = useRef<string | null>(null)
  const [manualTranslation, setManualTranslation] = useState(false)
  const [showOriginal, setShowOriginal] = useState(false)
  const targetLanguage = translation?.targetLanguage ?? null
  const currentTranslation = translated.data?.targetLanguage === targetLanguage ? translated.data : null
  const translatedVisible = Boolean(currentTranslation && !showOriginal
    && (manualTranslation || (translation?.active && message.kind === 'inbound')))
  const displayedBody = translatedVisible ? currentTranslation?.body ?? message.body : message.body
  useEffect(() => {
    if (!translation?.active) {
      attemptedAutomatic.current = null
      return
    }
    if (!targetLanguage || message.kind !== 'inbound' || !message.body
      || message.deletedByCustomer || translated.isPending || currentTranslation
      || attemptedAutomatic.current === targetLanguage) return
    attemptedAutomatic.current = targetLanguage
    translated.mutate(targetLanguage, {
      onError: () => setShowOriginal(true),
    })
  }, [currentTranslation, message.body, message.deletedByCustomer, message.kind,
    targetLanguage, translated, translation?.active])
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
    if (translation?.available && targetLanguage) {
      items.push(currentTranslation ? {
        kind: 'item', id: 'translation-toggle',
        label: translatedVisible ? t('translation.showOriginal') : t('translation.showTranslation'),
        onSelect: () => {
          setManualTranslation(true)
          setShowOriginal(translatedVisible)
        },
      } : {
        kind: 'item', id: 'translate', label: t('translation.translateMessage'),
        onSelect: () => {
          setManualTranslation(true)
          setShowOriginal(false)
          translated.mutate(targetLanguage, {
            onError: () => setShowOriginal(true),
          })
        },
      })
    }
    items.push({
      kind: 'item', id: 'copy', label: t('timeline.copyText'),
      onSelect: () => void navigator.clipboard?.writeText(displayedBody),
    })
  }
  const failureSentence = message.deliveryState === 'failed' && message.deliveryErrorCode
    && DELIVERY_ERROR_CODES.has(message.deliveryErrorCode)
    ? t(`messages.deliveryError.${message.deliveryErrorCode}`, { provider: providerName(t, provider) })
    : null
  const bubbleClass = message.kind === 'note' ? 'comms-note-body'
    : message.kind === 'outbound' ? 'comms-bubble comms-bubble-outbound' : 'comms-bubble comms-bubble-inbound'
  const billingFailure = smsBillingFailure(message, provider)
  return (
    <div className={`comms-message flex min-w-0 items-center gap-1 ${message.kind === 'outbound' ? 'flex-row-reverse' : ''}`}>
      <div className="grid min-w-0 gap-2">
      <article className={`min-w-0 ${bubbleClass}`} title={fullDateLabel(message.occurredAt, i18n.language)}>
        {message.deletedByCustomer ? (
          <p className="text-sm italic text-[color:var(--tx3)]" data-message-state="unsent">{t('messages.unsent')}</p>
        ) : (
          <>
            {message.body ? <MessageBody body={displayedBody} /> : null}
            {translated.isPending ? (
              <div className="comms-bubble-footer text-[color:var(--tx3)]">{t('translation.translating')}</div>
            ) : null}
            {translated.isError ? (
              <div className="comms-bubble-footer text-[color:var(--danger-text)]">{t('translation.translateFailed')}</div>
            ) : null}
            {translatedVisible && currentTranslation ? (
              <div className="comms-bubble-footer text-[color:var(--tx3)]">
                {t('translation.translatedFrom', {
                  language: translationSourceLanguageName(
                    currentTranslation.sourceLanguage,
                    i18n.language,
                    t('translation.unknownLanguage'),
                  ),
                })}
              </div>
            ) : null}
            <CommsMessageAttachments message={message} provider={provider} />
          </>
        )}
        {message.kind === 'inbound' && message.replyDisposition === 'no_reply_needed' ? (
          <div className="comms-bubble-footer text-[color:var(--tx3)]">{t('reader.noReplyNeeded')}</div>
        ) : null}
        {message.kind === 'outbound' && message.deliveryState ? (
          <div className="comms-bubble-footer justify-end">
            <CommsDeliveryTicks delivery={message} provider={provider} sentAt={message.occurredAt} />
          </div>
        ) : null}
        {failureSentence ? (
          <div className="comms-bubble-footer text-[color:var(--danger-text)]">{failureSentence}</div>
        ) : null}
      </article>
      {billingFailure && (
        <BillingRecoveryNotice sms unconfirmedSms={billingFailure === 'smsBillingNotSent'}
          message={billingText(`recovery.${billingFailure}`)} />
      )}
      </div>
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
