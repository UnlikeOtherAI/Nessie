import { useMemo, useRef, useState } from 'react'
import { VirtualTranscript } from '../../primitives/VirtualTranscript'
import { Popover } from '../../overlays/Popover'
import { useTranslation } from 'react-i18next'
import {
  mailReplyRecipients,
  type ConnectedMailConversation,
  type ConnectedMailMessage,
  type MailReplyMode,
} from '@nessie/schemas'

import { mailAttachmentsZipPath, type MailAddress } from '../../../facades/mail/hooks'
import { EmailMessageBody } from '../mailbox/EmailMessageBody'
import { mailSenderAddress, splitMailSender } from '../mailbox/mail-sender'
import { Icon } from '../../primitives/icons'
import { useAttachmentViewer } from '../../shared/AttachmentViewer'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { EmailMessageAttachments } from '../mailbox/EmailMessageAttachments'
import { MailCalendarInviteCard } from './MailCalendarInviteCard'

type ConnectedMailConversationProps = {
  address?: MailAddress | null
  /** Stable source/account/folder/thread owner; message slices do not define identity. */
  scopeKey: string
  conversation: ConnectedMailConversation
  flagged?: boolean
  onAskAgent?: () => void
  onForward?: (message: ConnectedMailMessage) => void
  onOpenCreateTicket?: () => void
  onOpenSaveToDocs?: (target: {
    attachmentIndex: number
    filename: string
    messageId: string
    threadId: string
  }) => void
  onOpenSendToFinance?: (target: {
    attachmentIndex: number
    attachments: ConnectedMailMessage['attachments']
    messageId: string
    threadId: string
  }) => void
  onOpenShareInChannel?: () => void
  onOrganise?: (action: 'archive' | 'flag' | 'mark_read' | 'mark_unread' | 'move' | 'trash' | 'unflag') => void
  onReply?: (message: ConnectedMailMessage, mode?: MailReplyMode) => void
  organiseBusy?: boolean
  ownAddress?: string
  ownAddresses?: readonly string[]
  threadId?: string
  unread?: boolean
}

const isFinanceCandidate = (contentType: string): boolean => {
  const lower = contentType.toLowerCase()
  return lower === 'application/pdf' || lower.startsWith('image/')
}

const domainOfEmail = (address: string | undefined | null): string | null => {
  if (!address) return null
  const at = address.lastIndexOf('@')
  return at >= 0 ? address.slice(at + 1).trim().toLowerCase() : null
}

const CONSUMER_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'mac.com', 'yahoo.com', 'ymail.com', 'proton.me',
  'protonmail.com', 'aol.com', 'gmx.com', 'fastmail.com',
])

/** Live-provider conversation reader. Bodies are sanitized by the server and
 * retain the existing remote-content reveal affordance rather than a second
 * HTML rendering path. */
export const ConnectedMailConversationView = ({
  address,
  conversation,
  flagged,
  onAskAgent,
  onForward,
  onOpenCreateTicket,
  onOpenSaveToDocs,
  onOpenSendToFinance,
  onOpenShareInChannel,
  onOrganise,
  onReply,
  organiseBusy = false,
  ownAddress,
  ownAddresses,
  scopeKey,
  threadId,
  unread,
}: ConnectedMailConversationProps) => {
  const { t, i18n } = useTranslation('mailConnections')
  const auth = useOptionalAuthSession()
  const token = auth?.token ?? null
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token)
  const [expandedRecipients, setExpandedRecipients] = useState<Record<string, boolean>>({})
  const [moreOpen, setMoreOpen] = useState(false)
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null)

  const latestMessage = conversation.messages[conversation.messages.length - 1]
  const orderedMessages = useMemo(() => [...conversation.messages].reverse(), [conversation.messages])
  const ownAddressSet = useMemo(() => {
    const set = new Set<string>()
    for (const candidate of [ownAddress, ...(ownAddresses ?? []), auth?.me?.user.email]) {
      const normalized = candidate?.trim().toLowerCase()
      if (normalized) set.add(normalized)
    }
    return set
  }, [auth?.me?.user.email, ownAddress, ownAddresses])
  const ownDomain = domainOfEmail(ownAddress)
  const financeAttachment = conversation.messages
    .flatMap((msg) =>
      msg.attachments
        .map((att, index) => ({ att, index, msg }))
        .filter(({ att }) => isFinanceCandidate(att.contentType)),
    )[0]
  const hasMoreActions = Boolean(
    onOrganise || onOpenCreateTicket || (onOpenSendToFinance && financeAttachment) || onOpenShareInChannel,
  )

  return (
    <section aria-label={t('compose.conversation')} className="flex min-h-0 flex-col overflow-y-auto" data-testid="connected-mail-conversation">
      {address && latestMessage ? (
        <div className="mb-4 flex flex-wrap items-center gap-1.5 border-b border-[color:var(--sep)] pb-3">
          {onReply ? (
            <>
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => onReply(latestMessage)}
                type="button"
              >
                <Icon name="reply" size="sm" />
                <span>{t('compose.reply')}</span>
              </button>
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => onReply(latestMessage, 'all')}
                type="button"
              >
                <Icon name="reply" size="sm" />
                <span>{t('compose.replyAll')}</span>
              </button>
            </>
          ) : null}
          {onForward ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => onForward(latestMessage)}
              type="button"
            >
              <Icon name="arrowRight" size="sm" />
              <span>{t('compose.forward')}</span>
            </button>
          ) : null}
          {onOrganise ? (
            <>
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={organiseBusy}
                onClick={() => onOrganise('archive')}
                type="button"
              >
                <Icon name="archive" size="sm" />
                <span>{t('mail.actions.archive')}</span>
              </button>
              <button
                className="admin-button admin-button-secondary admin-button-compact text-[color:var(--danger-text)]"
                disabled={organiseBusy}
                onClick={() => onOrganise('trash')}
                type="button"
              >
                <Icon name="trash" size="sm" />
                <span>{t('mail.actions.trash')}</span>
              </button>
            </>
          ) : null}

          {onAskAgent ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={onAskAgent}
              type="button"
            >
              <Icon name="sparkles" size="sm" />
              <span>{t('help.askAgent')}</span>
            </button>
          ) : null}

          {hasMoreActions ? (
            <>
              <button
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                aria-label={t('mail.actions.moreActions')}
                className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => setMoreOpen((open) => !open)}
                ref={moreTriggerRef}
                type="button"
              >
                <Icon name="ellipsis" size="sm" />
                <span>{t('mail.actions.moreActions')}</span>
              </button>
              <Popover
                anchorOrigin
                anchorRef={moreTriggerRef}
                className="min-w-52 rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-1 shadow-lg"
                label={t('mail.actions.moreActions')}
                onClose={() => setMoreOpen(false)}
                open={moreOpen}
                placement="bottom-end"
                role="menu"
              >
                <div className="flex flex-col">
                  {onOrganise ? (
                    <>
                      <button
                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-[color:var(--tx)] hover:bg-[color:var(--surface)] disabled:opacity-50"
                        disabled={organiseBusy}
                        onClick={() => { setMoreOpen(false); onOrganise(flagged ? 'unflag' : 'flag') }}
                        role="menuitem"
                        type="button"
                      >
                        <Icon name="star" size="sm" />
                        <span>{t(flagged ? 'mail.actions.unflag' : 'mail.actions.flag')}</span>
                      </button>
                      <button
                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-[color:var(--tx)] hover:bg-[color:var(--surface)] disabled:opacity-50"
                        disabled={organiseBusy}
                        onClick={() => { setMoreOpen(false); onOrganise(unread ? 'mark_read' : 'mark_unread') }}
                        role="menuitem"
                        type="button"
                      >
                        <Icon name={unread ? 'check' : 'mail'} size="sm" />
                        <span>{t(unread ? 'mail.actions.markRead' : 'mail.actions.markUnread')}</span>
                      </button>
                      <button
                        className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-[color:var(--tx)] hover:bg-[color:var(--surface)] disabled:opacity-50"
                        disabled={organiseBusy}
                        onClick={() => { setMoreOpen(false); onOrganise('move') }}
                        role="menuitem"
                        type="button"
                      >
                        <Icon name="folder" size="sm" />
                        <span>{t('mail.actions.move')}</span>
                      </button>
                    </>
                  ) : null}
                  {onOpenCreateTicket ? (
                    <button
                      className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-[color:var(--tx)] hover:bg-[color:var(--surface)]"
                      onClick={() => { setMoreOpen(false); onOpenCreateTicket() }}
                      role="menuitem"
                      type="button"
                    >
                      <Icon name="checklist" size="sm" />
                      <span>{t('bridges.createTicket')}</span>
                    </button>
                  ) : null}
                  {onOpenSendToFinance && financeAttachment ? (
                    <button
                      className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-[color:var(--tx)] hover:bg-[color:var(--surface)]"
                      onClick={() => {
                        setMoreOpen(false)
                        onOpenSendToFinance({
                          attachmentIndex: financeAttachment.index,
                          attachments: financeAttachment.msg.attachments,
                          messageId: financeAttachment.msg.id,
                          threadId: financeAttachment.msg.threadId || (threadId ?? conversation.id),
                        })
                      }}
                      role="menuitem"
                      type="button"
                    >
                      <Icon name="credits" size="sm" />
                      <span>{t('bridges.sendToFinance')}</span>
                    </button>
                  ) : null}
                  {onOpenShareInChannel ? (
                    <button
                      className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-[color:var(--tx)] hover:bg-[color:var(--surface)]"
                      onClick={() => { setMoreOpen(false); onOpenShareInChannel() }}
                      role="menuitem"
                      type="button"
                    >
                      <Icon name="share" size="sm" />
                      <span>{t('bridges.shareInChannel')}</span>
                    </button>
                  ) : null}
                </div>
              </Popover>
            </>
          ) : null}
        </div>
      ) : null}

      {conversation.earlierMessagesMayExist ? (
        <p className="mb-3 text-xs text-[color:var(--tx3)]">{t('compose.earlier')}</p>
      ) : null}
      <VirtualTranscript list items={orderedMessages} scopeKey={scopeKey}
        follow={false} gap={16} itemKey={(message) => message.id} renderItem={(message, index) => {
          const sender = message.from ? splitMailSender(message.from) : null
          const senderAddress = mailSenderAddress(message.from)
          const senderDomain = domainOfEmail(senderAddress)
          const isExternal = Boolean(
            ownDomain
            && !CONSUMER_MAIL_DOMAINS.has(ownDomain)
            && senderDomain
            && senderDomain !== ownDomain
            && !message.providerSent,
          )
          const isOwnEmail = message.providerSent === true
            || (Boolean(senderAddress) && ownAddressSet.has(senderAddress))
          const all = ownAddress ? mailReplyRecipients(message, ownAddress, 'all') : null
          const single = ownAddress ? mailReplyRecipients(message, ownAddress) : null
          const canReplyAll = all && single && all.to.length + all.cc.length > single.to.length
          const detailsOpen = Boolean(expandedRecipients[message.id])
          const effectiveThreadId = message.threadId || threadId || conversation.id
          return (
            <article className={`border-[var(--sep)] pb-4 ${index === orderedMessages.length - 1 ? '' : 'border-b'}`} key={message.id}>
              <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
                <span className="font-medium text-[color:var(--tx)]">{sender?.name ?? t('compose.unknownSender')}</span>
                {sender?.address ? <span className="text-xs text-[color:var(--tx3)]">{sender.address}</span> : null}
                {isExternal ? (
                  <span className="rounded bg-[var(--warning-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[color:var(--warning-text)]">
                    {t('compose.externalSender')}
                  </span>
                ) : null}
                <span className="text-xs text-[color:var(--tx3)]">
                  {t('compose.to')} {detailsOpen || message.to.length <= 2 ? (message.to.join(', ') || t('compose.you')) : `${message.to[0]}, +${message.to.length - 1}`}
                </span>
                {message.cc.length > 0 ? (
                  <span className="text-xs text-[color:var(--tx3)]">
                    {t('compose.cc')} {detailsOpen || message.cc.length <= 2 ? message.cc.join(', ') : `${message.cc[0]}, +${message.cc.length - 1}`}
                  </span>
                ) : null}
                {(message.to.length > 2 || message.cc.length > 2) ? (
                  <button
                    className="text-xs text-[color:var(--lnk)] hover:underline"
                    onClick={() =>
                      setExpandedRecipients((prev) => ({ ...prev, [message.id]: !detailsOpen }))
                    }
                    type="button"
                  >
                    {t(detailsOpen ? 'compose.hideRecipients' : 'compose.showAllRecipients')}
                  </button>
                ) : null}
                {message.receivedAt ? (
                  <span className="ml-auto text-xs text-[color:var(--tx3)]">
                    {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(message.receivedAt))}
                  </span>
                ) : null}
              </div>

              {message.calendarInvite && address ? (
                <MailCalendarInviteCard
                  address={address}
                  invite={message.calendarInvite}
                  messageId={message.id}
                  threadId={effectiveThreadId}
                />
              ) : null}

              <EmailMessageBody alwaysLoadImages={isOwnEmail} message={message} />
              {message.attachments.length > 0 ? (
                <EmailMessageAttachments
                  attachments={message.attachments.map((file, attachmentIndex) => ({
                    ...file,
                    id: `${message.id}:${attachmentIndex}`,
                    mime: file.contentType,
                  }))}
                  downloadAllFilename={`${(message.subject || 'attachments').replace(/[^\w.-]+/g, '_')}.zip`}
                  downloadAllZipPath={
                    address
                      ? message.downloadZipPath ?? mailAttachmentsZipPath(address, effectiveThreadId, message.id)
                      : message.downloadZipPath
                  }
                  onOpen={openAttachment}
                  onSaveToDocs={
                    onOpenSaveToDocs
                      ? (att, attachmentIndex) =>
                          onOpenSaveToDocs({
                            attachmentIndex,
                            filename: att.filename,
                            messageId: message.id,
                            threadId: effectiveThreadId,
                          })
                      : undefined
                  }
                  onSendToFinance={
                    onOpenSendToFinance
                      ? (_att, attachmentIndex) =>
                          onOpenSendToFinance({
                            attachmentIndex,
                            attachments: message.attachments,
                            messageId: message.id,
                            threadId: effectiveThreadId,
                          })
                      : undefined
                  }
                  token={token}
                />
              ) : null}
              {(onReply || onForward) ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {onReply ? (
                    <button
                      className="admin-button admin-button-secondary"
                      onClick={() => onReply(message)}
                      type="button"
                    >
                      <Icon name="reply" size="sm" />
                      {t('compose.reply')}
                    </button>
                  ) : null}
                  {onReply && canReplyAll ? (
                    <button
                      className="admin-button admin-button-secondary"
                      onClick={() => onReply(message, 'all')}
                      type="button"
                    >
                      <Icon name="reply" size="sm" />
                      {t('compose.replyAll')}
                    </button>
                  ) : null}
                  {onForward ? (
                    <button
                      className="admin-button admin-button-secondary"
                      onClick={() => onForward(message)}
                      type="button"
                    >
                      <Icon name="arrowRight" size="sm" />
                      {t('compose.forward')}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </article>
          )
        }} />
      {attachmentViewer}
    </section>
  )
}
