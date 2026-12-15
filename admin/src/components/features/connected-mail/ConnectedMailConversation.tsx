import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  mailReplyRecipients,
  type ConnectedMailConversation,
  type ConnectedMailMessage,
  type MailReplyMode,
} from '@nessie/schemas'

import { mailAttachmentsZipPath, type MailAddress } from '../../../facades/mail/hooks'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { Button } from '../../primitives/Button'
import { Icon } from '../../primitives/icons'
import { VirtualTranscript } from '../../primitives/VirtualTranscript'
import { useAttachmentViewer } from '../../shared/AttachmentViewer'
import { EmailMessageAttachments, isFinanceSupportedMime } from '../mailbox/EmailMessageAttachments'
import { MailMessageCard } from '../mailbox/MailConversation'
import { mailSenderAddress, splitMailSender } from '../mailbox/mail-sender'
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
  const { t } = useTranslation('mailConnections')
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
        .filter(({ att }) => isFinanceSupportedMime(att.contentType)),
    )[0]

  const moreItems: ContextMenuItem[] = [
    ...(onOrganise ? [
      { disabled: organiseBusy, iconName: 'star' as const, id: 'flag', kind: 'item' as const,
        label: t(flagged ? 'mail.actions.unflag' : 'mail.actions.flag'),
        onSelect: () => onOrganise(flagged ? 'unflag' : 'flag') },
      { disabled: organiseBusy, iconName: (unread ? 'check' : 'mail') as 'check' | 'mail', id: 'read', kind: 'item' as const,
        label: t(unread ? 'mail.actions.markRead' : 'mail.actions.markUnread'),
        onSelect: () => onOrganise(unread ? 'mark_read' : 'mark_unread') },
      { disabled: organiseBusy, iconName: 'folder' as const, id: 'move', kind: 'item' as const,
        label: t('mail.actions.move'), onSelect: () => onOrganise('move') },
    ] : []),
    ...(onOpenCreateTicket ? [{
      iconName: 'checklist' as const, id: 'ticket', kind: 'item' as const,
      label: t('bridges.createTicket'), onSelect: onOpenCreateTicket,
    }] : []),
    ...(onOpenSendToFinance && financeAttachment ? [{
      iconName: 'credits' as const, id: 'finance', kind: 'item' as const,
      label: t('bridges.sendToFinance'),
      onSelect: () => onOpenSendToFinance({
        attachmentIndex: financeAttachment.index,
        attachments: financeAttachment.msg.attachments,
        messageId: financeAttachment.msg.id,
        threadId: financeAttachment.msg.threadId || (threadId ?? conversation.id),
      }),
    }] : []),
    ...(onOpenShareInChannel ? [{
      iconName: 'share' as const, id: 'share', kind: 'item' as const,
      label: t('bridges.shareInChannel'), onSelect: onOpenShareInChannel,
    }] : []),
  ]

  return (
    <section aria-label={t('compose.conversation')} className="flex min-h-0 flex-col overflow-y-auto" data-testid="connected-mail-conversation">
      {address && latestMessage ? (
        <div className="mb-4 flex flex-wrap items-center gap-1.5 border-b border-[color:var(--sep)] pb-3">
          {onReply ? (
            <>
              <Button compact onClick={() => onReply(latestMessage)}>
                <Icon name="reply" size="sm" />
                <span>{t('compose.reply')}</span>
              </Button>
              <Button compact onClick={() => onReply(latestMessage, 'all')}>
                <Icon name="reply" size="sm" />
                <span>{t('compose.replyAll')}</span>
              </Button>
            </>
          ) : null}
          {onForward ? (
            <Button compact onClick={() => onForward(latestMessage)}>
              <Icon name="arrowRight" size="sm" />
              <span>{t('compose.forward')}</span>
            </Button>
          ) : null}
          {onOrganise ? (
            <>
              <Button compact disabled={organiseBusy} onClick={() => onOrganise('archive')}>
                <Icon name="archive" size="sm" />
                <span>{t('mail.actions.archive')}</span>
              </Button>
              <Button className="text-[color:var(--danger-text)]" compact disabled={organiseBusy} onClick={() => onOrganise('trash')}>
                <Icon name="trash" size="sm" />
                <span>{t('mail.actions.trash')}</span>
              </Button>
            </>
          ) : null}
          {onAskAgent ? (
            <Button compact onClick={onAskAgent}>
              <Icon name="sparkles" size="sm" />
              <span>{t('help.askAgent')}</span>
            </Button>
          ) : null}
          {moreItems.length > 0 ? (
            <>
              <Button
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                aria-label={t('mail.actions.moreActions')}
                compact
                onClick={() => setMoreOpen((open) => !open)}
                ref={moreTriggerRef}
              >
                <Icon name="ellipsis" size="sm" />
                <span>{t('mail.actions.moreActions')}</span>
              </Button>
              {moreOpen ? (
                <ContextMenu
                  anchor={{ kind: 'element', ref: moreTriggerRef }}
                  items={moreItems}
                  label={t('mail.actions.moreActions')}
                  onClose={() => setMoreOpen(false)}
                  placement="bottom-end"
                  returnFocusRef={moreTriggerRef}
                />
              ) : null}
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
            <MailMessageCard
              afterBody={(
                <>
                  {message.attachments.length > 0 ? (
                    <EmailMessageAttachments
                      attachments={message.attachments.map((file, attachmentIndex) => ({
                        ...file, id: `${message.id}:${attachmentIndex}`, mime: file.contentType,
                      }))}
                      downloadAllFilename={`${(message.subject || 'attachments').replace(/[^\w.-]+/g, '_')}.zip`}
                      downloadAllZipPath={
                        address
                          ? message.downloadZipPath ?? mailAttachmentsZipPath(address, effectiveThreadId, message.id)
                          : message.downloadZipPath
                      }
                      onOpen={openAttachment}
                      onSaveToDocs={onOpenSaveToDocs
                        ? (att, attachmentIndex) => onOpenSaveToDocs({
                            attachmentIndex, filename: att.filename, messageId: message.id, threadId: effectiveThreadId,
                          })
                        : undefined}
                      onSendToFinance={onOpenSendToFinance
                        ? (_att, attachmentIndex) => onOpenSendToFinance({
                            attachmentIndex, attachments: message.attachments,
                            messageId: message.id, threadId: effectiveThreadId,
                          })
                        : undefined}
                      token={token}
                    />
                  ) : null}
                  {(onReply || onForward) ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {onReply ? <Button onClick={() => onReply(message)}><Icon name="reply" size="sm" />{t('compose.reply')}</Button> : null}
                      {onReply && canReplyAll ? (
                        <Button onClick={() => onReply(message, 'all')}><Icon name="reply" size="sm" />{t('compose.replyAll')}</Button>
                      ) : null}
                      {onForward ? <Button onClick={() => onForward(message)}><Icon name="arrowRight" size="sm" />{t('compose.forward')}</Button> : null}
                    </div>
                  ) : null}
                </>
              )}
              alwaysLoadImages={isOwnEmail}
              beforeBody={message.calendarInvite && address ? (
                <MailCalendarInviteCard
                  address={address}
                  invite={message.calendarInvite}
                  messageId={message.id}
                  threadId={effectiveThreadId} />
              ) : null}
              header={(
                <>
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
                      onClick={() => setExpandedRecipients((prev) => ({ ...prev, [message.id]: !detailsOpen }))}
                      type="button"
                    >
                      {t(detailsOpen ? 'compose.hideRecipients' : 'compose.showAllRecipients')}
                    </button>
                  ) : null}
                </>
              )}
              key={message.id}
              last={index === orderedMessages.length - 1}
              message={message}
              timestamp={message.receivedAt}
            />
          )
        }} />
      {attachmentViewer}
    </section>
  )
}
