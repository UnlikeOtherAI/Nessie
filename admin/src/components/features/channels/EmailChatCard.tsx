import { Skeleton } from '../../primitives/Skeleton'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTranscriptRowState } from '../../primitives/transcript-row-state'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { MailSurfaceDoorwayMetadata } from '@nessie/schemas'

import { mailPath, mailReplyPath, useConnectedMailAccounts, useConnectedMailConversation } from '../../../facades/mail/hooks'
import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { Dialog } from '../../shared/Dialog'
import { ConnectedMailConversationView } from '../connected-mail/ConnectedMailConversation'
import { EmailMessageBody } from '../mailbox/EmailMessageBody'
import { ChatCardShell } from '../../shared/ChatCardShell'

type Props = { projectedReceipt?: boolean; doorway: MailSurfaceDoorwayMetadata }

/** One durable selection; the provider and the current viewer still own its content. */
export const EmailChatCard = ({ doorway, projectedReceipt }: Props) => {
  const { t } = useTranslation('channels')
  const accounts = useConnectedMailAccounts()
  const account = !accounts.isError && accounts.data?.find((candidate) =>
    candidate.id === doorway.accountId && candidate.source === doorway.source && candidate.canRead,
  )
  const threadIds = doorway.mode === 'thread' ? [doorway.threadId!] : doorway.threadIds ?? []
  return (
    <ChatCardShell className="email-chat-card" testId="email-chat-card">
      {threadIds.length > 1 ? <p className="chat-card-header">{t('child.mailDoorway.selectedConversations')}</p> : null}
      {accounts.isLoading ? <Skeleton className="p-3" label={t('child.mailDoorway.loadingMail')} variant="list" /> : account ? (
        <ul className="email-chat-list">
          {threadIds.map((threadId) => <EmailChatRow projectedReceipt={projectedReceipt}
            doorway={doorway} key={threadId}
            ownAddress={account.address} threadId={threadId} />)}
        </ul>
      ) : <p className="p-3 text-sm" role="status">{t('child.mailDoorway.emailUnavailable')}</p>}
    </ChatCardShell>
  )
}

const EmailChatRow = ({
  doorway, ownAddress, threadId, projectedReceipt
}: Props & { ownAddress: string; threadId: string }) => {
  const { t, i18n } = useTranslation('channels')
  const navigate = useOpenRoute()
  const layout = useNavigationLayout()
  const previewId = useId()
  const address = { accountId: doorway.accountId, source: doorway.source, folder: doorway.folder }
  const conversation = useConnectedMailConversation(address, threadId)
  const [expanded, setExpanded] = useTranscriptRowState(`email-chat:${threadId}:expanded`, false)
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  // A failed refresh must hide cached mail, including an already-open reader.
  const readable = !conversation.isError ? conversation.data : undefined
  const message = readable?.messages.at(-1)
  const show = async (full: boolean) => {
    if (checking) return
    setChecking(true)
    try {
      const result = await conversation.refetch({ throwOnError: true })
      if (result.data) {
        setExpanded(true)
        if (full && layout === 'single' && !projectedReceipt) navigate(`${mailPath(address)}/threads/${encodeURIComponent(threadId)}`)
        else setOpen(full)
      }
    } catch { setExpanded(false); setOpen(false) }
    finally { setChecking(false) }
  }
  if (!message) return (
    <li className="p-3 text-sm" role="status">
      {conversation.isLoading ? <Skeleton label={t('child.mailDoorway.loadingEmail')} variant="detail" />
        : t('child.mailDoorway.emailUnavailable')}
      {conversation.isError ? <button className="ml-2 underline" onClick={() => void conversation.refetch()} type="button">{t('emailCard.retry')}</button> : null}
    </li>
  )
  return (
    <li className="email-chat-item">
      <button
        aria-controls={previewId}
        aria-expanded={expanded}
        className="email-chat-row"
        disabled={checking}
        onClick={() => expanded ? setExpanded(false) : void show(false)}
        type="button"
      >
        <span aria-hidden="true">{expanded ? '⌄' : '›'}</span>
        <span className="email-chat-sender">{message.from ?? t('emailCard.unknownSender')}</span>
        <span className="email-chat-subject">{message.subject || t('emailCard.noSubject')}</span>
        {message.receivedAt ? <time className="email-chat-date" dateTime={message.receivedAt}>{new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(new Date(message.receivedAt))}</time> : null}
      </button>
      {expanded ? (
        <div className="email-chat-preview" id={previewId}>
          <p className="mb-2 break-words font-semibold">{message.subject || t('emailCard.noSubject')}</p>
          <EmailMessageBody message={message} preview />
          <button aria-disabled={checking} className="mt-3 admin-button admin-button-secondary admin-button-compact" onClick={() => void show(true)} type="button">{t('emailCard.showWhole')}</button>
        </div>
      ) : null}
      <Dialog onClose={() => setOpen(false)} open={open && Boolean(readable)} size="full" title={message.subject || t('emailCard.noSubject')}>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
          <ConnectedMailConversationView
            scopeKey={JSON.stringify([address.source, address.accountId, address.folder, readable!.id])}
            conversation={readable!} ownAddress={ownAddress} onReply={projectedReceipt ? undefined : (reply, mode) => {
            setOpen(false)
            navigate(mailReplyPath(address, reply, mode))
          }} />
        </div>
      </Dialog>
    </li>
  )
}
