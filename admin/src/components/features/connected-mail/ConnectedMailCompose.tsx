import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ConnectedMailAccountRecord,
  ConnectedMailMessage,
  MailReplyMode,
  MailComposeCardRecord,
} from '@nessie/schemas'

import { Button } from '../../primitives/Button'
import { Skeleton } from '../../primitives/Skeleton'
import { ConfirmDialog } from '../../shared/ConfirmDialog'

import { draftKey, useDraft } from '../../../hooks/useDraft'
import { useLeaveGuard } from '../../../providers/useLeaveGuard'
import { useEmailMediaCheck } from '../../shared/email-composer/use-email-media-check'
import { useEmailComposerMedia } from '../comms/useEmailComposerMedia'
import { ConnectedMailComposerFields } from './ConnectedMailComposerFields'
import { useGmailDraft } from '../../../facades/gmail/hooks'
import {
  type ConnectedMailDraftResult,
  type MailAddress,
  useConnectedMailSend,
  useConnectedMailUndo,
} from '../../../facades/mail/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { GmailSendOutcomePanel, type GmailSendOutcome } from './GmailSendOutcomePanel'
import { GmailUnsupportedDraftPanel } from './GmailUnsupportedDraftPanel'
import { deriveMailSendOutcome } from './mail-send-outcome'
import { MailUndoSendToast } from './MailUndoSendToast'
import { useMailComposeAttachments } from './useMailComposeAttachments'
import { useMailComposeSend } from './useMailComposeSend'
import { useMailComposeSync } from './useMailComposeSync'
import {
  ConnectedMailComposeAttachments,
  ConnectedMailComposeFooter,
} from './ConnectedMailComposeParts'

import {
  emptyDraft,
  hasUnsavedMailComposeDraft,
  initialMailForwardDraft,
  initialMailReplyDraft,
  isFutureDate,
  reviveMailComposeDraft,
  type MailComposeDraft,
  type RecipientErrors,
  type RecipientField,
  validateMailComposeRecipients,
} from './mail-compose-draft'

export {
  hasUnsavedMailComposeDraft,
  reviveMailComposeDraft,
  validateMailComposeRecipients,
  type MailComposeDraft,
} from './mail-compose-draft'

type ConnectedMailComposeProps = {
  account: ConnectedMailAccountRecord
  accounts?: ConnectedMailAccountRecord[]
  address: MailAddress
  composeId?: string
  forwardMessage?: ConnectedMailMessage
  /** A chat route can hand its currently edited fields into this shared composer. */
  initialDraft?: MailComposeDraft
  newCompose?: boolean
  onNewComposeReady?: () => void
  onSent: () => void
  onStartNewEmail?: (composeId: string) => void
  onOpenSettings?: () => void
  onSwitchAccount?: (next: MailAddress) => void
  gmailDraftId?: string
  replyTo?: ConnectedMailMessage
  replyMode?: MailReplyMode
  replyReference?: Pick<MailComposeCardRecord, 'inReplyTo' | 'threadId'>
}

export const ConnectedMailCompose = ({
  account, accounts, address, composeId, forwardMessage, gmailDraftId, initialDraft, newCompose,
  onNewComposeReady, onOpenSettings, onSent, onStartNewEmail, onSwitchAccount,
  replyTo, replyMode = 'sender', replyReference,
}: ConnectedMailComposeProps) => {
  const { t } = useTranslation('mailConnections')
  const composerMedia = useEmailComposerMedia()
  const media = address.source === 'mailbox' ? composerMedia : undefined
  const { me } = useAuthSession()
  const principalScope = me ? `${me.user.id}:${me.context.organizationId}` : 'unresolved-session'
  const [activeGmailDraftId, setActiveGmailDraftId] = useState<string | undefined>(gmailDraftId)
  const [attachDocsOpen, setAttachDocsOpen] = useState(false)
  const [undoToastError, setUndoToastError] = useState<string | null>(null)
  const [undoToastDismissed, setUndoToastDismissed] = useState(false)
  const [sent, setSent] = useState<ConnectedMailDraftResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [recipientErrors, setRecipientErrors] = useState<RecipientErrors>({})
  const consumedNewComposeRef = useRef(false)
  const [recreateGmailDraft, setRecreateGmailDraft] = useState(false)
  const [editedProviderDraft, setEditedProviderDraft] = useState(false)

  const identity = activeGmailDraftId
    ? `gmail-draft:${activeGmailDraftId}`
    : composeId
      ? `new:${composeId}`
      : forwardMessage
        ? `forward:${forwardMessage.id}`
        : replyTo
          ? `${replyMode === 'all' ? 'reply-all' : 'reply'}:${replyTo.id}`
          : 'new:default'

  const initial = useMemo<MailComposeDraft>(() => {
    if (initialDraft) return initialDraft
    if (!composeId && forwardMessage) return initialMailForwardDraft(forwardMessage, address)
    if (!composeId && replyTo) return initialMailReplyDraft(replyTo, account.address, replyMode)
    return emptyDraft
  }, [account.address, address, composeId, forwardMessage, initialDraft, replyMode, replyTo])

  const draft = useDraft(
    activeGmailDraftId ? null : draftKey('mail-compose', `${principalScope}:${address.source}:${address.accountId}:${identity}`),
    {
      initial,
      // A reply's prefilled To/subject is a baseline, not an edited draft. The
      // draft primitive must therefore still hydrate a saved held-send action.
      isEmpty: (value) => !value.gmailDraftId && !value.gmailHeldSend && !value.heldSend && !value.mailboxSendActionId
        && !value.attachments?.length && !value.attachedDocuments?.length && !value.forwardedAttachments?.length
        && !value.mailboxSendNeedsCheck && !value.requestId
        && value.to === initial.to && value.cc === initial.cc && value.bcc === initial.bcc
        && value.subject === initial.subject && value.body === initial.body,
      revive: reviveMailComposeDraft,
    },
  )

  const providerDraft = useGmailDraft(address.source === 'gmail' && activeGmailDraftId ? activeGmailDraftId : null)
  const { files, clearFileDraft } = useMailComposeAttachments({
    accountId: address.accountId,
    draft,
    gmailDraftId: activeGmailDraftId,
    principalScope,
    providerFiles: providerDraft.data?.attachments,
  })
  const send = useConnectedMailSend(address)
  const undo = useConnectedMailUndo(address)
  // `useDraft`/`useQuery` hand back a fresh result object every render, so the callbacks stay stable.
  const { clear: clearComposeDraft, setDraft: setComposeDraft } = draft
  const clearDraft = useCallback(() => { clearComposeDraft(); clearFileDraft() }, [clearComposeDraft, clearFileDraft])

  const {
    activeHeldSend,
    autosaveStatus,
    createDraft,
    editedProviderDraftRef,
    gmailActionId,
    gmailActionStatus,
    heldGmailSend,
    hydratedDraftRef,
    lastAutosavedRef,
    mailboxAction,
    microsoftDraft,
    providerDraftRef,
    refetchGmailAction,
    reloadGmailDraftAfterUndo,
    setAutosaveStatus,
    universalSendAction,
    updateDraft,
  } = useMailComposeSync({
    activeGmailDraftId,
    address,
    clearDraft,
    clearFileDraft,
    draft,
    files,
    providerDraft,
    replyReference,
    replyTo,
    sendPending: send.isPending,
    setSent,
  })

  const existingProviderDraft =
    (address.source === 'gmail' || address.source === 'microsoft') && Boolean(activeGmailDraftId)
  const unsupportedProviderDraft =
    address.source === 'gmail' && existingProviderDraft && providerDraft.data?.editable === false

  useEffect(() => {
    if (!newCompose || consumedNewComposeRef.current) return
    // The acknowledgement opens a fresh identity, then consumes its route
    // marker. Future visits to that identity must restore its own edits.
    consumedNewComposeRef.current = true
    clearDraft()
    onNewComposeReady?.()
  }, [clearDraft, newCompose, onNewComposeReady])

  useEffect(() => {
    setActiveGmailDraftId(gmailDraftId)
    providerDraftRef.current = null
    hydratedDraftRef.current = null
    editedProviderDraftRef.current = false
    setEditedProviderDraft(false)
    lastAutosavedRef.current = ''
    setRecreateGmailDraft(false)
    setSent(null)
    setError(null)
    setUndoToastError(null)
    setAutosaveStatus('idle')
    setRecipientErrors({})
  }, [
    address.accountId, address.source, editedProviderDraftRef, forwardMessage?.id,
    gmailDraftId, hydratedDraftRef, lastAutosavedRef, providerDraftRef, replyTo?.id, setAutosaveStatus,
  ])

  useEffect(() => {
    setUndoToastDismissed(false)
  }, [activeHeldSend?.actionId, activeHeldSend?.sendAfter])

  const updateComposeDraft = (next: MailComposeDraft | ((current: MailComposeDraft) => MailComposeDraft)) => {
    editedProviderDraftRef.current = true
    setEditedProviderDraft(true)
    setAutosaveStatus('idle')
    setComposeDraft((current) => {
      const updated = typeof next === 'function' ? next(current) : next
      // A mailbox request key can already name a provider call whose browser
      // response was lost. Editing must not mint a fresh send identity.
      return updated
    })
  }

  const updateRecipient = (field: RecipientField, value: string) => {
    updateComposeDraft((current) => ({ ...current, [field]: value }))
    // A rejected submit owns the alert. Editing only removes that field's
    // previous error once it has become valid, so typing does not chatter.
    setRecipientErrors((current) => {
      if (!current[field]) return current
      const next = validateMailComposeRecipients({ ...draft.draft, [field]: value })
      return { ...current, [field]: next[field] }
    })
  }

  const sentConfirmation = deriveMailSendOutcome({
    activeHeldSend,
    gmailAction: gmailActionStatus.data,
    heldSend: heldGmailSend,
    mailboxAction: mailboxAction.data,
    mailboxActionId: draft.draft.mailboxSendActionId,
    mailboxNeedsCheck: draft.draft.mailboxSendNeedsCheck,
    sent,
    source: address.source,
    universalAction: universalSendAction.data,
  })
  const mailboxSendLocked = address.source === 'mailbox' && Boolean(draft.draft.mailboxSendNeedsCheck || (draft.draft.mailboxSendActionId && (
    mailboxAction.isPending || mailboxAction.isError || mailboxAction.data?.state !== 'ready'
  )))
  // A persisted action is ambiguous until the owner-only status endpoint says
  // it is editable again. A network failure/404 must not reopen Send.
  const gmailActionLocked = Boolean(address.source === 'gmail' && gmailActionId && (
    gmailActionStatus.isPending || gmailActionStatus.isError || gmailActionStatus.data?.state !== 'draft'
  ))
  const hasPendingHeldSend = Boolean(
    activeHeldSend
    && universalSendAction.data?.state !== 'cancelled'
    && universalSendAction.data?.state !== 'ready',
  )
  const hasActiveHold = Boolean(
    hasPendingHeldSend
    && activeHeldSend
    && isFutureDate(activeHeldSend.sendAfter)
    && universalSendAction.data?.state !== 'sent',
  )
  const hasUnsavedDraft = hasUnsavedMailComposeDraft({
    autosaveStatus,
    current: draft.draft,
    existingProviderDraft,
    hasActiveHold: hasPendingHeldSend,
    hasEditedProviderDraft: editedProviderDraft,
    initial,
    sentConfirmed: Boolean(sentConfirmation),
    stagedFileCount: files.staged.length,
  })
  const leaveBlocker = useLeaveGuard(hasUnsavedDraft)
  const showUndoToast = hasActiveHold
    && !undoToastDismissed
    && !(sentConfirmation && address.source === 'gmail')
  const composerLocked = !account.canSend || gmailActionLocked || mailboxSendLocked || hasPendingHeldSend
    || send.isPending || createDraft.isPending || updateDraft.isPending
  const mediaReview = useEmailMediaCheck(!sentConfirmation && account.canSend ? media?.check : undefined,
    draft.draft.body, send.error)

  const {
    startNewEmailAfterUnknownDelivery,
    startNewGmailDraft,
    submit,
    undoGmailSend,
  } = useMailComposeSend({
    account,
    activeGmailDraftId,
    activeHeldSend,
    address,
    clearDraft,
    createDraft,
    draft,
    editedProviderDraftRef,
    files,
    heldGmailSend,
    hydratedDraftRef,
    mediaBlocked: mediaReview.blocked,
    onStartNewEmail,
    providerDraftRef,
    reloadGmailDraftAfterUndo,
    replyReference,
    replyTo,
    send,
    sent,
    setActiveGmailDraftId,
    setError,
    setRecipientErrors,
    setRecreateGmailDraft,
    setSent,
    setUndoToastError,
    undo,
    updateDraft,
  })

  const toastPortal = showUndoToast && activeHeldSend ? (
    <MailUndoSendToast
      errorMessage={undoToastError}
      onDismiss={() => setUndoToastDismissed(true)}
      onUndo={() => void undoGmailSend()}
      sendAfter={activeHeldSend.sendAfter}
      undoPending={undo.isPending}
    />
  ) : null

  if (sentConfirmation) {
    return (
      <>
        <GmailSendOutcomePanel
          onBackToMail={onSent}
          onStartNewEmail={startNewEmailAfterUnknownDelivery}
          onUndo={() => void undoGmailSend()}
          outcome={sentConfirmation satisfies GmailSendOutcome}
          undoPending={undo.isPending}
        />
        {toastPortal}
      </>
    )
  }

  if ((address.source === 'gmail' || address.source === 'microsoft')
    && existingProviderDraft && hydratedDraftRef.current !== activeGmailDraftId) {
    const activeDraft = address.source === 'gmail' ? providerDraft : microsoftDraft
    return <DraftReadState failed={activeDraft.isError} onOpenSettings={onOpenSettings}
      onRetry={() => void activeDraft.refetch()} />
  }
  if (unsupportedProviderDraft && providerDraft.data) return <GmailUnsupportedDraftPanel
    attachments={providerDraft.data.attachments} reason={providerDraft.data.unsupportedReason}
  />

  const attachedDocuments = draft.draft.attachedDocuments ?? []
  const forwardedFiles = draft.draft.forwardedAttachments ?? []
  const existingDocIds = new Set(attachedDocuments.map((doc) => doc.id))

  return (
    <>
      <form
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[var(--page-gutter)] py-4"
        noValidate
        onSubmit={(event) => { event.preventDefault(); void submit() }}
      >
        <ConnectedMailComposerFields
          accountAddress={account.address}
          accounts={accounts}
          address={address}
          attachments={(
            <ConnectedMailComposeAttachments
              attachedDocuments={attachedDocuments}
              composerLocked={composerLocked}
              files={files}
              forwardedFiles={forwardedFiles}
              onUpdateDraft={updateComposeDraft}
            />
          )}
          disabled={composerLocked}
          draft={draft.draft}
          errors={recipientErrors}
          media={media}
          mediaReview={mediaReview}
          onRecipient={updateRecipient}
          onSubmitShortcut={() => void submit()}
          onSwitchAccount={!replyTo && !forwardMessage && !activeGmailDraftId ? onSwitchAccount : undefined}
          onUpdate={(patch) => updateComposeDraft((value) => ({ ...value, ...patch }))}
        />
        <ConnectedMailComposeFooter
          attachDocsOpen={attachDocsOpen}
          autosaveStatus={autosaveStatus}
          canSend={account.canSend}
          composerLocked={composerLocked}
          error={error}
          existingDocIds={existingDocIds}
          files={files}
          gmailActionStatusIsError={gmailActionStatus.isError}
          mailboxDeliveryUnknown={mailboxAction.data?.state === 'delivery_unknown'}
          mediaBlocked={mediaReview.blocked}
          onAttachDocument={(doc) =>
            updateComposeDraft((current) => ({
              ...current,
              attachedDocuments: [...(current.attachedDocuments ?? []), doc],
            }))
          }
          onCloseAttachDocs={() => setAttachDocsOpen(false)}
          onOpenAttachDocs={() => setAttachDocsOpen(true)}
          onOpenSettings={onOpenSettings}
          onRefetchGmailAction={() => void refetchGmailAction()}
          onStartNewGmailDraft={startNewGmailDraft}
          recreateGmailDraft={recreateGmailDraft}
          replyTo={replyTo}
          sendPending={send.isPending}
          toastPortal={toastPortal}
        />
      </form>
      <ConfirmDialog
        blocking
        body={t('compose.leaveBody')}
        cancelLabel={t('compose.leaveStay')}
        confirmLabel={t('compose.leaveDiscard')}
        destructive
        onCancel={() => leaveBlocker.reset?.()}
        onConfirm={() => {
          setEditedProviderDraft(false)
          clearDraft()
          files.clearStaged()
          leaveBlocker.proceed?.()
        }}
        open={leaveBlocker.state === 'blocked' && hasUnsavedDraft}
        title={t('compose.leaveTitle')}
      />
    </>
  )
}

const DraftReadState = ({ failed, onOpenSettings, onRetry }: {
  failed: boolean; onOpenSettings?: () => void; onRetry: () => void
}) => {
  const { t } = useTranslation('mailConnections')
  if (!failed) return <Skeleton className="px-[var(--page-gutter)] py-6" label={t('compose.loadingGmailDraft')} variant="detail" />
  return (
    <section className="px-[var(--page-gutter)] py-6">
      <p aria-live="polite" className="text-sm text-[color:var(--danger)]">{t('compose.gmailDraftLoadFailed')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={onRetry}>{t('compose.retry')}</Button>
        {onOpenSettings ? <Button onClick={onOpenSettings}>{t('mail.openSettings')}</Button> : null}
      </div>
    </section>
  )
}
