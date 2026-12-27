import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ConnectedMailAccountRecord,
  ConnectedMailConversation,
  ConnectedMailMessage,
  ConnectedMailOrganiseAction,
  MailComposeCardRecord,
  MailReplyMode,
} from '@nessie/schemas'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { type MailAddress, useConnectedMailFolders, useOrganiseConnectedMailThreads } from '../../../facades/mail/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Button } from '../../primitives/Button'
import { Skeleton } from '../../primitives/Skeleton'
import { FormError } from '../../shared/FormActions'
import { FormDialog } from '../../shared/FormDialog'
import { QueryState } from '../../shared/QueryState'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { ConnectedMailCompose, type MailComposeDraft } from './ConnectedMailCompose'
import { ConnectedMailComposeDialog } from './ConnectedMailComposeDialog'
import { ConnectedMailConversationView } from './ConnectedMailConversation'
import { type FinanceBridgeTarget } from './MailBridgeDialogs'
import { MailboxProblemPanel } from './MailboxProblemPanel'
import { type SaveToDocsTarget } from './SaveMailAttachmentToDocsDialog'

/** The open email: its subject, then the conversation, scrolled as one. */
export const MailReader = ({
  address,
  conversation,
  flagged,
  heading: Heading,
  onAskAgent,
  onForward,
  onOpenCreateTicket,
  onOpenSaveToDocs,
  onOpenSendToFinance,
  onOpenShareInChannel,
  onOrganise,
  onReply,
  organiseBusy,
  ownAddress,
  ownAddresses,
  readError,
  scopeKey,
  threadId,
  unread,
}: {
  address?: MailAddress | null
  conversation: ConnectedMailConversation
  flagged?: boolean
  heading: 'h1' | 'h2'
  onAskAgent?: () => void
  onForward?: (message: ConnectedMailMessage) => void
  onOpenCreateTicket?: () => void
  onOpenSaveToDocs?: (target: SaveToDocsTarget) => void
  onOpenSendToFinance?: (target: FinanceBridgeTarget) => void
  onOpenShareInChannel?: () => void
  onOrganise?: (action: 'archive' | 'flag' | 'mark_read' | 'mark_unread' | 'move' | 'trash' | 'unflag') => void
  onReply: (message: ConnectedMailMessage, mode?: MailReplyMode) => void
  organiseBusy?: boolean
  ownAddress?: string
  ownAddresses?: readonly string[]
  readError?: string
  scopeKey: string
  threadId?: string
  unread?: boolean
}) => {
  const { t } = useTranslation('mailConnections')
  return (
    <div className="flex min-h-0 min-w-0 flex-col overflow-y-auto px-[var(--page-gutter)] py-4">
      <Heading className="mb-4 text-lg font-semibold text-[color:var(--tx)]">
        {conversation.messages.at(-1)?.subject || conversation.messages[0]?.subject || t('mail.noSubject')}
      </Heading>
      <FormError className="mb-4">{readError}</FormError>
      <ConnectedMailConversationView
        address={address}
        conversation={conversation}
        flagged={flagged}
        onAskAgent={onAskAgent}
        onForward={onForward}
        onOpenCreateTicket={onOpenCreateTicket}
        onOpenSaveToDocs={onOpenSaveToDocs}
        onOpenSendToFinance={onOpenSendToFinance}
        onOpenShareInChannel={onOpenShareInChannel}
        onOrganise={onOrganise}
        onReply={onReply}
        organiseBusy={organiseBusy}
        ownAddress={ownAddress}
        ownAddresses={ownAddresses}
        scopeKey={scopeKey}
        threadId={threadId}
        unread={unread}
      />
    </div>
  )
}

/** A transport failure is not an entitlement answer: saying "not available to
 *  you" for a dropped request would misreport why the surface is empty. */
export const MailAccountsUnreachable = ({ onRetry }: { onRetry: () => void }) => {
  const { t } = useTranslation('mailConnections')
  return (
    <section className="px-[var(--page-gutter)] py-6">
      <p className="text-sm text-[color:var(--tx2)]">{t('mail.accountsError')}</p>
      <Button className="mt-3" onClick={onRetry}>{t('mail.tryAgain')}</Button>
    </section>
  )
}

/** An account this viewer is not entitled to reads the same as one that never
 *  existed, so the surface says neither which it was. */
export const MailAccountMissing = () => {
  const navigate = useOpenRoute()
  const { t } = useTranslation('mailConnections')
  return (
    <section className="px-[var(--page-gutter)] py-6">
      <p className="text-sm text-[color:var(--tx2)]">{t('mail.accountMissing')}</p>
      <Button className="mt-3" onClick={() => navigate('/channels/inbox')}>{t('mail.chooseAccount')}</Button>
    </section>
  )
}

export const MailBatchSelectionPanel = ({
  busy,
  onClear,
  onOrganise,
  selectedCount,
}: {
  busy: boolean
  onClear: () => void
  onOrganise: (action: Exclude<ConnectedMailOrganiseAction, 'move' | 'labels'>) => void
  selectedCount: number
}) => {
  const { t } = useTranslation('mailConnections')
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <div>
        <h2 className="text-lg font-semibold text-[color:var(--tx)]">
          {t('mail.bulk.selectedCount', { count: selectedCount })}
        </h2>
        <p className="mt-1 text-sm text-[color:var(--tx3)]">{t('mail.bulk.summaryHelp')}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {([
          ['mark_read', t('mail.actions.markRead')],
          ['flag', t('mail.actions.flag')],
          ['archive', t('mail.actions.archive')],
        ] as const).map(([action, label]) => (
          <Button disabled={busy} key={action} onClick={() => onOrganise(action)}>{label}</Button>
        ))}
        <Button className="text-[color:var(--danger-text)]" disabled={busy} onClick={() => onOrganise('trash')}>
          {t('mail.actions.trash')}
        </Button>
        <Button onClick={onClear}>{t('mail.bulk.clearSelection')}</Button>
      </div>
    </div>
  )
}

export const MoveMailToFolderDialog = ({
  address,
  onClose,
  onMoved,
  threadIds,
}: {
  address: MailAddress
  onClose: () => void
  onMoved: () => void
  threadIds: string[]
}) => {
  const { t } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  const [choice, setChoice] = useState('')
  const query = useConnectedMailFolders(address)
  const organise = useOrganiseConnectedMailThreads()
  const folders = query.data?.filter((entry) => entry.selectable) ?? []
  const loading = query.isPending || query.isFetching
  const targetFolder = !loading && !query.isError ? folders.find((entry) => entry.id === choice)?.id : undefined
  return (
    <FormDialog
      cancelLabel={t('compose.cancel')}
      error={organise.isError ? formErrorMessage(organise.error, t('mail.actions.organiseFailed')) : null}
      largeClose={false}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        if (!targetFolder || organise.isPending) return
        organise.mutate({
          address, input: { action: 'move', folder: address.folder, targetFolder, threadIds },
        }, { onSuccess: onMoved })
      }}
      open
      pending={organise.isPending}
      submitDisabled={!targetFolder}
      submitLabel={t('mail.actions.move')}
      title={t('mail.actions.moveToFolder')}
    >
      <QueryState
        className="py-2"
        emptyLabel={t('mail.actions.noDestination')}
        errorLabel={t('inbox.foldersLoadFailed')}
        isEmpty={!folders.length}
        loadingLabel={commonT('loading')}
        query={{ isError: query.isError, isLoading: loading, refetch: query.refetch }}
      >
        {() => (
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{t('mail.actions.destinationFolder')}</span>
            <select className="admin-input" disabled={organise.isPending}
              onChange={(event) => setChoice(event.target.value)} value={targetFolder ?? ''}>
              <option disabled value="">{commonT('identitySelect.choose')}</option>
              {folders.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
          </label>
        )}
      </QueryState>
    </FormDialog>
  )
}

export const ConnectedMailComposeView = ({
  account,
  accounts,
  address,
  agentCardError,
  agentCardFetching,
  agentCardId,
  cardReplyReference,
  closeCompose,
  completeNewCompose,
  composeId,
  forwardMessageId,
  gmailDraftId,
  newCompose,
  onOpenSettings,
  onStartNewEmail,
  onSwitchAccount,
  replyMessageId,
  replyMode,
  replyTo,
  resolvedCardDraft,
  routedCardDraft,
}: {
  account?: ConnectedMailAccountRecord
  accounts?: ConnectedMailAccountRecord[]
  address: MailAddress
  agentCardError: boolean
  agentCardFetching: boolean
  agentCardId?: string
  cardReplyReference?: Pick<MailComposeCardRecord, 'inReplyTo' | 'threadId'>
  closeCompose: () => void
  completeNewCompose: () => void
  composeId?: string
  forwardMessageId?: string
  gmailDraftId?: string
  newCompose: boolean
  onOpenSettings: (acc: ConnectedMailAccountRecord) => void
  onStartNewEmail: (id: string) => void
  onSwitchAccount: (next: MailAddress) => void
  replyMessageId?: string
  replyMode: MailReplyMode
  replyTo?: ConnectedMailMessage
  resolvedCardDraft?: MailComposeDraft
  routedCardDraft?: MailComposeDraft
}) => {
  const { t } = useTranslation('mailConnections')
  if (agentCardId && agentCardFetching && !resolvedCardDraft) {
    return <Skeleton className="px-[var(--page-gutter)] py-6" label={t('mail.draftLoading')} variant="detail" />
  }
  if (agentCardId && (!resolvedCardDraft || agentCardError)) {
    return (
      <section className="px-[var(--page-gutter)] py-6">
        <p aria-live="polite" className="text-sm text-[color:var(--danger)]">{t('mail.draftGone')}</p>
      </section>
    )
  }
  if (account && !account.canCompose) {
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader backLabel={t('mail.back')} onBack={closeCompose} title={t('mail.compose')} />
        <MailboxProblemPanel
          message={t('mail.draftUnavailable')}
          primary={{ label: t('mail.openSettings'), onPress: () => onOpenSettings(account) }}
        />
      </div>
    )
  }
  if (account && agentCardId) {
    return (
      <ConnectedMailComposeDialog
        account={account}
        address={address}
        composeId={composeId}
        forwardMessage={forwardMessageId ? replyTo : undefined}
        gmailDraftId={gmailDraftId}
        initialDraft={resolvedCardDraft ?? routedCardDraft}
        onClose={closeCompose}
        onNewComposeReady={completeNewCompose}
        onOpenSettings={() => onOpenSettings(account)}
        onSent={closeCompose}
        onStartNewEmail={onStartNewEmail}
        open
        replyMode={replyMode}
        replyReference={cardReplyReference}
        replyTo={replyTo}
      />
    )
  }
  if (!account) return null
  return (
    <div className="flex h-full flex-col">
      <ScreenHeader backLabel={t('mail.back')} onBack={closeCompose} title={t('mail.compose')} />
      <ConnectedMailCompose
        account={account}
        accounts={accounts}
        address={address}
        composeId={composeId}
        forwardMessage={forwardMessageId ? replyTo : undefined}
        gmailDraftId={gmailDraftId}
        initialDraft={resolvedCardDraft ?? routedCardDraft}
        key={`${composeId ?? 'default'}:${gmailDraftId ?? replyMessageId ?? forwardMessageId ?? 'new'}:${replyMode}`}
        newCompose={newCompose}
        onNewComposeReady={completeNewCompose}
        onOpenSettings={() => onOpenSettings(account)}
        onSent={closeCompose}
        onStartNewEmail={onStartNewEmail}
        onSwitchAccount={onSwitchAccount}
        replyMode={replyMode}
        replyReference={cardReplyReference}
        replyTo={forwardMessageId ? undefined : replyTo}
      />
    </div>
  )
}
