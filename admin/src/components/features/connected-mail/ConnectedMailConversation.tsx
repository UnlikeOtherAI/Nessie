import { VirtualTranscript } from '../../primitives/VirtualTranscript'
import { useTranslation } from 'react-i18next'
import { mailReplyRecipients, type ConnectedMailConversation, type ConnectedMailMessage, type MailReplyMode } from '@nessie/schemas'

import { EmailMessageBody } from '../mailbox/EmailMessageBody'
import { splitMailSender } from '../mailbox/mail-sender'
import { Icon } from '../../primitives/icons'
import { useAttachmentViewer } from '../../shared/AttachmentViewer'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { EmailMessageAttachments } from '../mailbox/EmailMessageAttachments'

type ConnectedMailConversationProps = {
  /** Stable source/account/folder/thread owner; message slices do not define identity. */
  scopeKey: string
  conversation: ConnectedMailConversation
  onReply?: (message: ConnectedMailMessage, mode?: MailReplyMode) => void
  ownAddress?: string
}

/** Live-provider conversation reader. Bodies are sanitized by the server and
 * retain the existing remote-content reveal affordance rather than a second
 * HTML rendering path. */
export const ConnectedMailConversationView = ({
  conversation,
  scopeKey,
  onReply,
  ownAddress,
}: ConnectedMailConversationProps) => {
  const { t, i18n } = useTranslation('mailConnections')
  const { token } = useAuthSession()
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token)
  return (
  <section aria-label={t('compose.conversation')} className="flex min-h-0 flex-col overflow-y-auto" data-testid="connected-mail-conversation">
    {conversation.earlierMessagesMayExist ? (
      <p className="mb-3 text-xs text-[color:var(--tx3)]">{t('compose.earlier')}</p>
    ) : null}
      <VirtualTranscript list items={conversation.messages} scopeKey={scopeKey}
        follow={false} gap={16} itemKey={(message) => message.id} renderItem={(message, index) => {
        const sender = message.from ? splitMailSender(message.from) : null
        const all = ownAddress ? mailReplyRecipients(message, ownAddress, 'all') : null
        const single = ownAddress ? mailReplyRecipients(message, ownAddress) : null
        const canReplyAll = all && single && all.to.length + all.cc.length > single.to.length
        return (
        <article className={`border-[var(--sep)] pb-4 ${index === conversation.messages.length - 1 ? '' : 'border-b'}`} key={message.id}>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{sender?.name ?? t('compose.unknownSender')}</span>
            {sender?.address ? <span className="text-xs text-[color:var(--tx3)]">{sender.address}</span> : null}
            <span className="text-xs text-[color:var(--tx3)]">{t('compose.to')} {message.to.join(', ') || t('compose.you')}</span>
            {message.cc.length > 0 ? <span className="text-xs text-[color:var(--tx3)]">{t('compose.cc')} {message.cc.join(', ')}</span> : null}
            {message.receivedAt ? <span className="ml-auto text-xs text-[color:var(--tx3)]">{new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(message.receivedAt))}</span> : null}
          </div>
          <EmailMessageBody message={message} />
          {message.attachments.length > 0 ? (
            <EmailMessageAttachments onOpen={openAttachment} token={token}
              attachments={message.attachments.map((file, index) => ({
                ...file, id: `${message.id}:${index}`, mime: file.contentType,
              }))} />
          ) : null}
          {onReply && <div className="mt-3 flex flex-wrap gap-2">
          <button
            className="admin-button admin-button-secondary"
            onClick={() => onReply(message)}
            type="button"
          >
            <Icon name="reply" size="sm" />
            {t('compose.reply')}
          </button>
          {canReplyAll ? <button className="admin-button admin-button-secondary"
            onClick={() => onReply(message, 'all')} type="button">
            <Icon name="reply" size="sm" />{t('compose.replyAll')}
          </button> : null}
          </div>}
        </article>
        )
      }} />
    {attachmentViewer}
  </section>
  )
}
