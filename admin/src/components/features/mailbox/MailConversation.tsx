import type { EmailMessageRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'

import { EmailMessageBody } from './EmailMessageBody'
import type { MailboxThreadSummary } from './MailboxWorkspace'

type MailConversationProps = {
  messages: readonly EmailMessageRecord[]
  thread?: Pick<MailboxThreadSummary, 'subject'>
  messageActions?: (message: EmailMessageRecord) => ReactNode
}

/** The thread reader is data-only so every entitled mail source shares it. */
export const MailConversation = ({ messages, thread, messageActions }: MailConversationProps) => {
  const { t } = useTranslation('mailConnections')
  return (
  <section
    aria-label={thread?.subject ? t('mail.conversationNamed', { subject: thread.subject }) : t('mail.conversation')}
    className="flex min-h-0 flex-col overflow-y-auto px-[var(--page-gutter)] py-4"
    data-testid="mailbox-reading-pane"
  >
    {thread ? <h2 className="mb-3 text-lg font-semibold text-[color:var(--tx)]">{thread.subject}</h2> : null}
    <ol className="flex flex-col gap-4">
      {messages.map((message) => (
        <MailMessage actions={messageActions?.(message)} key={message.id} message={message} />
      ))}
    </ol>
  </section>
  )
}

export const MailMessage = ({ message, actions }: { message: EmailMessageRecord; actions?: ReactNode }) => {
  const { t, i18n } = useTranslation('mailConnections')
  const locale = i18n.resolvedLanguage ?? i18n.language
  return (
  <li className="border-b border-[var(--sep)] pb-4 last:border-b-0" id={`mail-message-${message.id}`}>
    <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
      <span className="max-w-full break-words font-medium text-[color:var(--tx)]">
        {message.direction === 'inbound'
          ? message.fromName ?? message.fromAddress
          : t('mail.youAddress', { address: message.fromAddress })}
      </span>
      {message.direction === 'inbound' && message.fromName ? (
        <span className="max-w-full break-all text-xs text-[color:var(--tx3)]">{message.fromAddress}</span>
      ) : null}
      <span className="max-w-full break-all text-xs text-[color:var(--tx3)]">{t('mail.toAddresses', { addresses: message.toAddresses.join(', ') })}</span>
      <span className="ml-auto text-xs text-[color:var(--tx3)]">
        {new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(message.occurredAt))}
      </span>
    </div>
    {message.deliveryState && message.deliveryState !== 'sent' ? (
      <p className="mb-2 text-xs text-[color:var(--warning-text)]">{deliveryLabel(message.deliveryState, t)}</p>
    ) : null}
    <EmailMessageBody message={message} />
    {actions ? <div className="mt-3 flex flex-wrap items-center gap-2">{actions}</div> : null}
    {message.attachments.length > 0 ? (
      <ul className="mt-2 flex flex-wrap gap-2">
        {message.attachments.map((attachment) => (
          <li
            className="rounded-md border border-[var(--sep)] px-2 py-1 text-xs text-[color:var(--tx2)]"
            key={attachment.id}
          >
            {attachment.filename}
          </li>
        ))}
      </ul>
    ) : null}
  </li>
  )
}

const deliveryLabel = (state: NonNullable<EmailMessageRecord['deliveryState']>, t: (key: string) => string): string => {
  switch (state) {
    case 'queued': return t('mail.deliveryQueued')
    case 'sending': return t('mail.deliverySending')
    case 'bounced': return t('mail.deliveryBounced')
    case 'complained': return t('mail.deliveryComplained')
    case 'delivery_unknown': return t('mail.deliveryUnknown')
    default: return ''
  }
}
