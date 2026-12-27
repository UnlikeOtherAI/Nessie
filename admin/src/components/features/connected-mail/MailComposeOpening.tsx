import { useEffect, useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { useConnectedMailConversation } from '../../../facades/mail/hooks'
import { Skeleton } from '../../primitives/Skeleton'
import { ConnectedMailCompose } from './ConnectedMailCompose'
import { MailboxProblemPanel } from './MailboxProblemPanel'

export type MailComposeOriginal = {
  forward?: boolean
  messageId: string
  threadId?: string
}

type EditorProps = Omit<ComponentProps<typeof ConnectedMailCompose>, 'replyTo' | 'forwardMessage'> & {
  onClose: () => void
  onOpenSettings: () => void
}

export type MailComposeOpeningProps = EditorProps & { original?: MailComposeOriginal }

/** Only mount the editor once its draft identity and reply headers are known.
 * Otherwise even a brief wait for the original opens the saved new-email draft. */
export const MailComposeOpening = ({ original, ...props }: MailComposeOpeningProps) => {
  const { address, composeId, gmailDraftId, replyMode } = props
  const key = JSON.stringify([address.source, address.accountId, address.folder, composeId, gmailDraftId,
    original?.threadId, original?.messageId, original?.forward, replyMode])
  return original
    ? <ComposeFromMessage key={key} original={original} {...props} />
    : <ConnectedMailCompose key={key} {...props} />
}

const ComposeFromMessage = ({ original, ...props }: EditorProps & { original: MailComposeOriginal }) => {
  const { t } = useTranslation('mailConnections')
  const { account, address, onClose, onOpenSettings } = props
  const { threadId, messageId, forward } = original
  const canRead = account.canRead && Boolean(threadId && messageId)
  const conversation = useConnectedMailConversation(canRead ? address : null, threadId)
  const messages = conversation.data?.id === threadId ? conversation.data?.messages : undefined
  const found = messageId === 'latest' ? messages?.at(-1) : messages?.find((item) => item.id === messageId)
  // A later refresh must never retarget an open reply to a new arrival.
  const [opened, setOpened] = useState(found)
  useEffect(() => {
    if (!opened && found) setOpened(found)
  }, [found, opened])

  if (!canRead) {
    return <MailboxProblemPanel
      message={account.canRead ? t('mailErrors.chooseConversation') : t('mail.unavailable')}
      primary={account.canRead ? { label: t('mail.back'), onPress: onClose }
        : { label: t('mail.openSettings'), onPress: onOpenSettings }}
    />
  }
  const message = opened ?? found
  if (!message) {
    return conversation.isFetching
      ? <Skeleton className="px-[var(--page-gutter)] py-6" label={t('mail.loadingConversation')} variant="detail" />
      : <MailboxProblemPanel message={t('mail.loadConversationError')}
          primary={{ label: t('mail.tryAgain'), onPress: () => void conversation.refetch() }} />
  }
  return <ConnectedMailCompose {...props} forwardMessage={forward ? message : undefined}
    replyTo={forward ? undefined : message} />
}
