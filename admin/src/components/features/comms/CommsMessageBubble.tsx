import { useTranscriptRowState } from '../../primitives/transcript-row-state'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Ellipsis } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CommsConversationDetail, CommsEndpointProvider, CommsMessage } from '@nessie/schemas'

import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { EmailHtmlFrame } from '../mailbox/EmailHtmlFrame'
import { commsEmailPlainText, isCommsEmailHtml } from './comms-email-body'
import { CommsDeliveryTicks } from './CommsDeliveryTicks'
import { CommsMessageAttachments } from './CommsMessageAttachments'
import { fullDateLabel } from './inbox-format'
import { providerName } from '../../../facades/comms/provider-names'
import { smsBillingFailure } from './sms-credit-recovery'
import { BillingRecoveryNotice } from '../billing/BillingRecoveryNotice'
import { useTranslateMessage } from '../../../facades/comms/translation'
import { languageFlagEmoji, sharesBaseLanguage, translationSourceLanguageName } from './LanguagePicker'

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
  const [expanded, setExpanded] = useTranscriptRowState('comms:body-expanded', false)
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

/** Isolated HTML email body inside Clients timelines so CSS/tables never leak as raw code. */
const CommsEmailHtmlBody = ({ alwaysLoadImages = false, body, messageId, subject }: {
  alwaysLoadImages?: boolean
  body: string
  messageId: string
  subject: string
}) => {
  const { t: mailT } = useTranslation('mailConnections')
  const imageIdentity = `${messageId}:${body}`
  const [loadedImageIdentity, setLoadedImageIdentity] = useTranscriptRowState<string | null>('comms:loaded-images', null)
  const imagesLoaded = alwaysLoadImages || loadedImageIdentity === imageIdentity
  const hasBlockedImages = useMemo(() => body.includes('data-blocked-src='), [body])
  const html = useMemo(
    () => (imagesLoaded ? body.replaceAll('data-blocked-src=', 'src=') : body),
    [body, imagesLoaded],
  )
  return (
    <div className="min-w-0 max-w-full">
      {hasBlockedImages && !imagesLoaded && (
        <div className="email-remote-images">
          <span>{mailT('mail.remoteImagesBlocked')}</span>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => setLoadedImageIdentity(imageIdentity)}
            type="button"
          >
            {mailT('mail.loadImages')}
          </button>
        </div>
      )}
      <EmailHtmlFrame html={html} imagesLoaded={imagesLoaded} title={subject} />
    </div>
  )
}

/** The other participant's language stays available without taking over the bubble. */
const AlternateLanguageBody = ({ body, flag, label }: { body: string; flag: string | null; label: string }) => {
  const { t } = useTranslation('comms')
  const text = useRef<HTMLParagraphElement | null>(null)
  const [expanded, setExpanded] = useTranscriptRowState('comms:alternate-expanded', false)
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
    <div className="comms-bubble-alternate">
      <span className="comms-bubble-alternate-label">{label}</span>
      <p className="comms-bubble-alternate-body" data-clamped={expanded ? undefined : 'true'} ref={text}>
        {flag ? <span aria-hidden="true" className="comms-bubble-language-flag">{flag}</span> : null}
        {body}
      </p>
      {overflows || expanded ? (
        <button className="comms-text-button comms-bubble-alternate-toggle"
          onClick={() => setExpanded((value) => !value)} type="button">
          {expanded ? t('timeline.showLess') : t('timeline.showMore')}
        </button>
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
export const CommsMessageBubble = ({
  canUpdateState,
  conversationId,
  message,
  onDisposition,
  onCreateTicket,
  provider,
  translation,
}: {
  canUpdateState: boolean
  conversationId: string
  message: CommsMessage
  onDisposition: (message: CommsMessage) => void
  /** Starts a ticket around this message (docs/standards/clients-conversation-tickets.md). */
  onCreateTicket?: (messageId: string) => void
  provider: CommsEndpointProvider
  translation?: CommsConversationDetail['translation']
}) => {
  const { t, i18n } = useTranslation('comms')
  const { t: billingText } = useTranslation('billing')
  const menu = useContextMenu()
  const button = useRef<HTMLButtonElement | null>(null)
  const [manualTranslation, setManualTranslation] = useTranscriptRowState('comms:manual-translation', false)
  const [showOriginal, setShowOriginal] = useTranscriptRowState('comms:show-original', false)
  const targetLanguage = translation?.targetLanguage ?? null
  const retainedSource = message.kind === 'outbound' ? message.translationSource : null
  const retainedSourceMatches = Boolean(translation?.active && targetLanguage && retainedSource
    && sharesBaseLanguage(retainedSource.sourceLanguage, targetLanguage))
  const automaticTranslation = Boolean(translation?.active && targetLanguage && message.body
    && !message.deletedByCustomer && (message.kind === 'inbound'
      || (message.kind === 'outbound' && retainedSource
        && !sharesBaseLanguage(retainedSource.sourceLanguage, targetLanguage))))
  const translated = useTranslateMessage(
    conversationId,
    message.id,
    targetLanguage,
    manualTranslation || automaticTranslation,
  )
  const currentTranslation = translated.data?.targetLanguage === targetLanguage ? translated.data : null
  const retainedSourceVisible = retainedSourceMatches && !showOriginal
  const translatedVisible = Boolean(currentTranslation && !showOriginal
    && (manualTranslation || (translation?.active && message.kind !== 'note')))
  const operatorLanguageVisible = translatedVisible || retainedSourceVisible
  const displayedBody = translatedVisible
    ? currentTranslation?.body ?? message.body
    : retainedSourceVisible ? retainedSource?.body ?? message.body : message.body
  const alternateBody = operatorLanguageVisible && displayedBody.trim() !== message.body.trim()
    ? message.body : null
  const alternateLanguage = translatedVisible && currentTranslation
    ? currentTranslation.sourceLanguage : retainedSource?.targetLanguage ?? null
  const alternateLanguageFlag = alternateLanguage ? languageFlagEmoji(alternateLanguage) : null
  const alternateLabel = alternateLanguage ? t(message.kind === 'outbound'
    ? 'translation.sentToClientIn' : 'translation.customerWroteIn', {
    language: translationSourceLanguageName(
      alternateLanguage,
      i18n.language,
      t('translation.unknownLanguage'),
    ),
  }) : null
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
  const isHtmlEmail = provider === 'email' && !message.deletedByCustomer && isCommsEmailHtml(displayedBody)
  const copyableBody = provider === 'email' ? commsEmailPlainText(displayedBody) : displayedBody
  const alternatePlainBody = provider === 'email' && alternateBody ? commsEmailPlainText(alternateBody) : alternateBody
  if (message.body && !message.deletedByCustomer) {
    if (translation?.available && targetLanguage) {
      items.push(currentTranslation || retainedSourceMatches ? {
        kind: 'item', id: 'translation-toggle',
        label: operatorLanguageVisible ? t('translation.showOriginal') : t('translation.showTranslation'),
        onSelect: () => {
          setManualTranslation(true)
          setShowOriginal(operatorLanguageVisible)
        },
      } : {
        kind: 'item', id: 'translate', label: t('translation.translateMessage'),
        onSelect: () => {
          setManualTranslation(true)
          setShowOriginal(false)
          void translated.refetch()
        },
      })
    }
    items.push({
      kind: 'item', id: 'copy', label: t('timeline.copyText'),
      onSelect: () => void navigator.clipboard?.writeText(copyableBody),
    })
  }
  if (onCreateTicket && !message.deletedByCustomer) {
    items.push({
      kind: 'item', id: 'create-ticket', label: t('tickets.createFromMessage'),
      onSelect: () => onCreateTicket(message.id),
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
      <article
        className={`min-w-0 ${bubbleClass}`}
        data-nessie-site-agent-context-only={items.length ? '' : undefined}
        data-nessie-site-agent-gestures={items.length ? 'context' : undefined}
        onContextMenu={items.length ? (event) => {
          if ((event.target as Element).closest(
            'button, a, input, textarea, select, [role="button"], [contenteditable="true"]',
          )) return
          menu.openAt(event)
        } : undefined}
        title={fullDateLabel(message.occurredAt, i18n.language)}
      >
        {message.deletedByCustomer ? (
          <p className="text-sm italic text-[color:var(--tx3)]" data-message-state="unsent">{t('messages.unsent')}</p>
        ) : (
          <>
            {message.body
              ? (isHtmlEmail
                  ? <CommsEmailHtmlBody alwaysLoadImages={message.kind === 'outbound'} body={displayedBody}
                      messageId={message.id} subject={t('providers.email')} />
                  : <MessageBody body={displayedBody} />)
              : null}
            {alternatePlainBody && alternateLabel ? (
              <AlternateLanguageBody body={alternatePlainBody} flag={alternateLanguageFlag} label={alternateLabel} />
            ) : null}
            {translated.isFetching ? (
              <div className="comms-bubble-footer text-[color:var(--tx3)]">{t('translation.translating')}</div>
            ) : null}
            {translated.isError ? (
              <div className="comms-bubble-footer text-[color:var(--danger-text)]">{t('translation.translateFailed')}</div>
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
