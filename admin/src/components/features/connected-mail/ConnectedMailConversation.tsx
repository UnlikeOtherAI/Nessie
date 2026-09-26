import { useTranslation } from 'react-i18next'
import type { ConnectedMailConversation, ConnectedMailMessage } from '@nessie/schemas'

import { EmailMessageBody } from '../mailbox/EmailMessageBody'

type ConnectedMailConversationProps = {
  conversation: ConnectedMailConversation
  onReply: (message: ConnectedMailMessage) => void
}

/** Live-provider conversation reader. Bodies are sanitized by the server and
 * retain the existing remote-content reveal affordance rather than a second
 * HTML rendering path. */
export const ConnectedMailConversationView = ({
  conversation,
  onReply,
}: ConnectedMailConversationProps) => {
  const { t, i18n } = useTranslation('mailConnections')
  return (
  <section aria-label={t('compose.conversation')} className="flex min-h-0 flex-col overflow-y-auto" data-testid="connected-mail-conversation">
    {conversation.earlierMessagesMayExist ? (
      <p className="mb-3 text-xs text-[color:var(--tx3)]">{t('compose.earlier')}</p>
    ) : null}
    <ol className="flex flex-col gap-4">
      {conversation.messages.map((message) => (
        <li className="border-b border-[var(--sep)] pb-4 last:border-b-0" key={message.id}>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{message.from ?? t('compose.unknownSender')}</span>
            <span className="text-xs text-[color:var(--tx3)]">{t('compose.to')} {message.to.join(', ') || t('compose.you')}</span>
            {message.cc.length > 0 ? <span className="text-xs text-[color:var(--tx3)]">{t('compose.cc')} {message.cc.join(', ')}</span> : null}
            {message.receivedAt ? <span className="ml-auto text-xs text-[color:var(--tx3)]">{new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(message.receivedAt))}</span> : null}
          </div>
          <EmailMessageBody message={message} />
          {message.attachments.length > 0 ? (
            <p className="mt-2 text-xs text-[color:var(--tx3)]">
              {message.attachments.map((attachment) => attachment.filename).join(', ')}
            </p>
          ) : null}
          <button className="mt-3 text-xs font-semibold text-[color:var(--accent)]" onClick={() => onReply(message)} type="button">
            {t('compose.reply')}
          </button>
        </li>
      ))}
    </ol>
  </section>
  )
}
