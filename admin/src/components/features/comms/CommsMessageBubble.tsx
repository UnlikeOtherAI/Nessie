import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpointProvider, CommsMessage } from '@nessie/schemas'
import { Pill } from '../../primitives/Pill'
import { customerName, isMetaProvider, providerName } from './provider-names'

/** The Meta refusals a failed reply can carry, each with a sentence a person can act on. */
const DELIVERY_ERROR_CODES = new Set([
  'NEEDS_REAUTHORIZATION', 'WINDOW_CLOSED', 'RECIPIENT_UNAVAILABLE', 'RATE_LIMITED', 'PROVIDER_REJECTED',
])

const messageDateLabel = (value: string): string =>
  new Intl.DateTimeFormat(undefined, {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  }).format(new Date(value))

const Author = ({ message, provider }: { message: CommsMessage; provider: CommsEndpointProvider }) => {
  const { t } = useTranslation('comms')
  if (message.authorKind === 'provider') {
    return <>{t('messages.sentFrom', { provider: providerName(t, provider) })}</>
  }
  // A customer Meta could not name reads as where they wrote from, as their row does.
  const label = message.authorLabel
    ?? (message.authorKind === 'customer' && isMetaProvider(provider)
      ? customerName(t, provider, null) : t('messages.unknownAuthor'))
  return (
    <>
      {label}
      {message.authorKind === 'agent' ? (
        <Pill className="ml-1.5 align-middle" radius="chip" size="sm" uppercase={false}>{t('messages.agent')}</Pill>
      ) : null}
      {message.kind === 'note' ? ` · ${t('messages.note')}` : ''}
    </>
  )
}

/**
 * One message in a conversation. What arrived beside the text is named
 * rather than shown — Nessie holds labels, not the files — so the pills send
 * the reader to where the files are.
 */
export const CommsMessageBubble = ({ message, provider, children }: {
  message: CommsMessage
  provider: CommsEndpointProvider
  /** Controls that act on the message, such as marking that it needs no reply. */
  children?: ReactNode
}) => {
  const { t } = useTranslation('comms')
  const time = (
    <time dateTime={message.occurredAt}>{messageDateLabel(message.occurredAt)}</time>
  )
  const frame = `min-w-0 max-w-[82%] rounded-xl px-3 py-2 ${message.kind === 'note'
    ? 'border border-dashed border-[color:var(--sep)] bg-[color:var(--sb)]'
    : message.kind === 'outbound' ? 'bg-[color:var(--overlay)]' : 'bg-[color:var(--panel)]'}`
  if (message.deletedByCustomer) {
    return (
      <article className={frame} data-message-state="unsent">
        <div className="mb-1 text-xs text-[color:var(--tx3)]">{time}</div>
        <p className="text-sm italic text-[color:var(--tx3)]">{t('messages.unsent')}</p>
      </article>
    )
  }
  const failureSentence = message.deliveryState === 'failed' && message.deliveryErrorCode
    && DELIVERY_ERROR_CODES.has(message.deliveryErrorCode)
    ? t(`messages.deliveryError.${message.deliveryErrorCode}`, { provider: providerName(t, provider) })
    : null
  return (
    <article className={frame} data-author-kind={message.authorKind ?? undefined}>
      <div className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-[color:var(--tx3)]">
        <span className="min-w-0 [overflow-wrap:anywhere]"><Author message={message} provider={provider} /></span>
        {time}
      </div>
      {message.body ? (
        <p className="break-words whitespace-pre-wrap text-sm text-[color:var(--tx)]">{message.body}</p>
      ) : null}
      {message.attachments.length > 0 ? (
        <div className={`flex flex-wrap items-center gap-1.5 ${message.body ? 'mt-2' : ''}`}>
          {message.attachments.map((attachment, index) => (
            // Attachments carry only a kind, so their position is what tells two photos apart.
            <Pill key={`${attachment.kind}-${index}`} radius="chip" size="sm" uppercase={false}>
              {t(`attachments.${attachment.kind}`)}
            </Pill>
          ))}
          {isMetaProvider(provider) ? (
            <span className="text-xs text-[color:var(--tx3)]">{t('attachments.openToView', { provider: providerName(t, provider) })}</span>
          ) : null}
        </div>
      ) : null}
      {message.deliveryState ? (
        <div className={`mt-1 text-xs ${message.deliveryState === 'failed' ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx3)]'}`}>
          {t(`delivery.${message.deliveryState}`)}
          {failureSentence ? ` · ${failureSentence}` : ''}
        </div>
      ) : null}
      {children}
    </article>
  )
}
