import { VirtualTranscript } from '../../primitives/VirtualTranscript'
import type { EmailMessageRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useMemo, type ReactNode } from 'react'

import { EmailMessageBody } from './EmailMessageBody'
import type { MailboxThreadSummary } from './MailboxWorkspace'
import { EmailMessageAttachments } from './EmailMessageAttachments'
import { useAttachmentViewer, type ViewableAttachment } from '../../shared/AttachmentViewer'

export type MailMessageCardProps = {
  actions?: ReactNode
  afterBody?: ReactNode
  alwaysLoadImages?: boolean
  beforeBody?: ReactNode
  header: ReactNode
  id?: string
  last?: boolean
  message: Parameters<typeof EmailMessageBody>[0]['message']
  timestamp?: string | null
}

/** Shared message card layout used by both hosted and connected mail readers. */
export const MailMessageCard = ({
  actions, afterBody, alwaysLoadImages, beforeBody, header, id, last = true, message, timestamp,
}: MailMessageCardProps) => {
  const { i18n } = useTranslation('mailConnections')
  const locale = i18n.resolvedLanguage ?? i18n.language
  return (
    <article className={`border-[var(--sep)] pb-4 ${last ? '' : 'border-b'}`} id={id}>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
        {header}
        {timestamp ? (
          <span className="ml-auto text-xs text-[color:var(--tx3)]">
            {new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp))}
          </span>
        ) : null}
      </div>
      {beforeBody}
      <EmailMessageBody alwaysLoadImages={alwaysLoadImages} message={message} />
      {actions ? <div className="mt-3 flex flex-wrap items-center gap-2">{actions}</div> : null}
      {afterBody}
    </article>
  )
}

type MailConversationProps = {
  scopeKey: string
  messages: readonly EmailMessageRecord[]
  thread?: Pick<MailboxThreadSummary, 'subject'>
  messageActions?: (message: EmailMessageRecord) => ReactNode
  token?: string | null
}

/** The thread reader is data-only so every entitled mail source shares it. */
export const MailConversation = ({
  scopeKey, messages, thread, messageActions, token = null,
}: MailConversationProps) => {
  const { t } = useTranslation('mailConnections')
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token)
  const orderedMessages = useMemo(() => [...messages].reverse(), [messages])
  return (
    <section
      aria-label={thread?.subject ? t('mail.conversationNamed', { subject: thread.subject }) : t('mail.conversation')}
      className="flex min-h-0 flex-col overflow-y-auto px-[var(--page-gutter)] py-4"
      data-testid="mailbox-reading-pane"
    >
      {thread ? <h2 className="mb-3 text-lg font-semibold text-[color:var(--tx)]">{thread.subject}</h2> : null}
      <VirtualTranscript list items={orderedMessages} scopeKey={scopeKey} follow={false} gap={16}
        itemKey={(message) => message.id} renderItem={(message, index) => (
          <MailMessage last={index === orderedMessages.length - 1} actions={messageActions?.(message)}
            key={message.id} message={message}
            onOpenAttachment={openAttachment} token={token} />
        )} />
      {attachmentViewer}
    </section>
  )
}

export const MailMessage = ({ message, last = true, actions, onOpenAttachment = () => {}, token = null }: {
  message: EmailMessageRecord
  last?: boolean
  actions?: ReactNode
  onOpenAttachment?: (attachment: ViewableAttachment) => void
  token?: string | null
}) => {
  const { t } = useTranslation('mailConnections')
  return (
    <MailMessageCard
      actions={actions}
      afterBody={message.attachments.length > 0 ? (
        <EmailMessageAttachments onOpen={onOpenAttachment} token={token}
          attachments={message.attachments.map((file) => ({ ...file, sizeBytes: Number(file.sizeBytes) }))} />
      ) : null}
      beforeBody={message.deliveryState && message.deliveryState !== 'sent' ? (
        <p className="mb-2 text-xs text-[color:var(--warning-text)]">{deliveryLabel(message.deliveryState, t)}</p>
      ) : null}
      header={(
        <>
          <span className="max-w-full break-words font-medium text-[color:var(--tx)]">
            {message.direction === 'inbound'
              ? message.fromName ?? message.fromAddress
              : t('mail.youAddress', { address: message.fromAddress })}
          </span>
          {message.direction === 'inbound' && message.fromName ? (
            <span className="max-w-full break-all text-xs text-[color:var(--tx3)]">{message.fromAddress}</span>
          ) : null}
          <span className="max-w-full break-all text-xs text-[color:var(--tx3)]">
            {t('mail.toAddresses', { addresses: message.toAddresses.join(', ') })}
          </span>
        </>
      )}
      id={`mail-message-${message.id}`}
      last={last}
      message={message}
      timestamp={message.occurredAt}
    />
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
