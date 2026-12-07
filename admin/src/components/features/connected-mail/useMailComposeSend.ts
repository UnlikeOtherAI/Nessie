import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import {
  ConnectedMailComposeInputSchema,
  type ConnectedMailAccountRecord,
  type ConnectedMailMessage,
  type MailComposeCardRecord,
} from '@nessie/schemas'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  type ConnectedMailDraftResult,
  type MailAddress,
  type useConnectedMailDraft,
  type useConnectedMailSend,
  type useConnectedMailUndo,
  type useUpdateConnectedMailDraft,
} from '../../../facades/mail/hooks'
import { emailMediaProblems } from '../../shared/email-composer/use-email-media-check'
import {
  isFutureDate,
  mailComposeReplyHeaders,
  recipients,
  validateMailComposeRecipients,
  type MailComposeDraft,
  type RecipientErrors,
} from './mail-compose-draft'
import { type useMailComposeAttachments } from './useMailComposeAttachments'

const HOLD_WINDOW_MS = 15_000

type ComposeFilesState = ReturnType<typeof useMailComposeAttachments>['files']

export const useMailComposeSend = ({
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
  mediaBlocked,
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
}: {
  account: ConnectedMailAccountRecord
  activeGmailDraftId: string | undefined
  activeHeldSend: MailComposeDraft['heldSend']
  address: MailAddress
  clearDraft: () => void
  createDraft: ReturnType<typeof useConnectedMailDraft>
  draft: {
    draft: MailComposeDraft
    flush: () => Promise<void>
    setDraft: (next: MailComposeDraft | ((current: MailComposeDraft) => MailComposeDraft)) => void
  }
  editedProviderDraftRef: MutableRefObject<boolean>
  files: ComposeFilesState
  heldGmailSend: MailComposeDraft['gmailHeldSend']
  hydratedDraftRef: MutableRefObject<string | null>
  mediaBlocked: boolean
  onStartNewEmail?: (composeId: string) => void
  providerDraftRef: MutableRefObject<{ contentFingerprint: string; id: string } | null>
  reloadGmailDraftAfterUndo: (freshRequestId: string) => Promise<void>
  replyReference?: Pick<MailComposeCardRecord, 'inReplyTo' | 'threadId'>
  replyTo?: ConnectedMailMessage
  send: ReturnType<typeof useConnectedMailSend>
  sent: ConnectedMailDraftResult | null
  setActiveGmailDraftId: Dispatch<SetStateAction<string | undefined>>
  setError: Dispatch<SetStateAction<string | null>>
  setRecipientErrors: Dispatch<SetStateAction<RecipientErrors>>
  setRecreateGmailDraft: Dispatch<SetStateAction<boolean>>
  setSent: Dispatch<SetStateAction<ConnectedMailDraftResult | null>>
  setUndoToastError: Dispatch<SetStateAction<string | null>>
  undo: ReturnType<typeof useConnectedMailUndo>
  updateDraft: ReturnType<typeof useUpdateConnectedMailDraft>
}) => {
  const { t } = useTranslation('mailConnections')
  const { setDraft: setComposeDraft } = draft

  const submit = async () => {
    if (mediaBlocked) return
    setError(null)
    setUndoToastError(null)
    if (files.isUploading || files.staged.some((file) => file.status === 'error')) return
    if (!account.canSend) {
      setError(t('compose.sendUnavailable'))
      return
    }
    const current = draft.draft
    const documentIds = current.attachedDocuments?.map((doc) => doc.id) ?? []
    const forwarded = current.forwardedAttachments?.map((item) => ({
      accountId: item.accountId,
      attachmentIndex: item.attachmentIndex,
      ...(item.folder ? { folder: item.folder } : {}),
      messageId: item.messageId,
      source: item.source,
      threadId: item.threadId,
    })) ?? []
    const input = {
      attachmentIds: files.attachmentIds,
      ...(address.source === 'gmail' ? {
        retainedAttachmentFingerprints: files.staged
          .flatMap((file) => file.emailFileFingerprint ? [file.emailFileFingerprint] : []),
      } : {}),
      bcc: recipients(draft.draft.bcc),
      body: draft.draft.body,
      cc: recipients(draft.draft.cc),
      ...(documentIds.length > 0 ? { documentIds } : {}),
      format: 'rich' as const,
      ...(forwarded.length > 0 ? { forwardedAttachments: forwarded } : {}),
      ...(typeof current.includeSignature === 'boolean' ? { includeSignature: current.includeSignature } : {}),
      // The provider-facing reply header is its RFC Message-ID, not the
      // mailbox-local UID/Gmail message id used by this reader's route.
      ...mailComposeReplyHeaders(replyTo, replyReference),
      subject: draft.draft.subject,
      to: recipients(draft.draft.to),
    }
    const parsedInput = ConnectedMailComposeInputSchema.safeParse(input)
    const fieldErrors = validateMailComposeRecipients(current)
    setRecipientErrors(fieldErrors)
    if (Object.keys(fieldErrors).length > 0) {
      setError(t('compose.fixRecipients'))
      return
    }
    if (!parsedInput.success) {
      setError(t('compose.recipientAndBody'))
      return
    }
    const validInput = parsedInput.data
    const existingActionId = providerDraftRef.current?.id ?? current.gmailDraftId ?? activeGmailDraftId
    let requestId = current.requestId
    if (address.source === 'mailbox' || !existingActionId) {
      requestId ??= crypto.randomUUID()
      // Persist the action key before crossing the network boundary. The API
      // owns replay after this point, even if this tab crashes mid-request.
      setComposeDraft({ ...current, requestId })
      await draft.flush()
    }
    try {
      const supportsProviderDraft = address.source === 'gmail' || address.source === 'microsoft'
      const gmailAction = supportsProviderDraft
        ? providerDraftRef.current
          ? await updateDraft.mutateAsync({ draftId: providerDraftRef.current.id, input: validInput })
          : existingActionId
            ? await updateDraft.mutateAsync({ draftId: existingActionId, input: validInput })
            : await createDraft.mutateAsync({
                ...validInput,
                idempotencyKey: requestId!,
              })
        : null
      if (gmailAction) {
        providerDraftRef.current = {
          contentFingerprint: gmailAction.contentFingerprint ?? '',
          id: gmailAction.id,
        }
        if (!activeGmailDraftId) {
          // A create can succeed even when the following send loses its
          // response. Keep its durable action id in the local draft so retry
          // updates/reuses it instead of creating another provider draft.
          setComposeDraft({ ...current, gmailDraftId: gmailAction.id, requestId })
          await draft.flush()
        }
        setRecreateGmailDraft(false)
      }
      const result = gmailAction
        ? await send.mutateAsync({
            draftId: gmailAction.id,
            expectedFingerprint: gmailAction.contentFingerprint,
            holdMs: HOLD_WINDOW_MS,
          })
        : await send.mutateAsync({
            ...validInput,
            folder: address.folder,
            holdMs: HOLD_WINDOW_MS,
            idempotencyKey: requestId!,
          })
      const heldSend = gmailAction && (result.status === 'sending' || result.status === 'held') && result.sendAfter
        ? { draftId: gmailAction.id, sendAfter: result.sendAfter }
        : undefined
      const universalActionId = result.actionId || (result.status === 'held' ? result.id : undefined)
      const isHeldWindow = Boolean(
        universalActionId && result.sendAfter && isFutureDate(result.sendAfter)
        && (result.status === 'held' || result.status === 'sending'),
      )

      if (isHeldWindow && universalActionId && result.sendAfter) {
        setComposeDraft({
          ...current,
          ...(heldSend ? { gmailDraftId: heldSend.draftId, gmailHeldSend: heldSend } : {}),
          heldSend: {
            actionId: universalActionId,
            ...(gmailAction?.id ? { draftId: gmailAction.id } : {}),
            sendAfter: result.sendAfter,
            source: address.source,
          },
          requestId,
        })
        await draft.flush()
      } else if (heldSend) {
        // Persist the action identity before rendering the confirmation. A
        // reload can only offer Undo; it cannot recreate or resend this draft.
        setComposeDraft({ ...current, gmailDraftId: heldSend.draftId, gmailHeldSend: heldSend, requestId })
        await draft.flush()
      } else if (address.source === 'mailbox' && result.status === 'dispatching' && result.actionId) {
        setComposeDraft({ ...current, mailboxSendActionId: result.actionId, requestId })
        await draft.flush()
      } else {
        clearDraft()
        files.clearStaged()
      }
      if (!isHeldWindow || address.source === 'gmail') {
        setSent({ ...result, id: result.id || result.actionId || gmailAction?.id || '' })
      }
    } catch (cause) {
      if (cause instanceof ApiClientError && ['ATTACHMENTS_UNAVAILABLE', 'ATTACHMENTS_TOO_LARGE'].includes(cause.code ?? '')) {
        setError(t(cause.code === 'ATTACHMENTS_TOO_LARGE' ? 'reader.filesTooLarge' : 'reader.filesUnavailable', { ns: 'comms' }))
      } else if (address.source === 'mailbox' && !(cause instanceof ApiClientError)) {
        setComposeDraft({ ...current, mailboxSendNeedsCheck: true, requestId })
        await draft.flush()
        setError(t('compose.unknownDelivery'))
      } else if (cause instanceof ApiClientError && cause.code === 'DRAFT_CHANGED' && !providerDraftRef.current) {
        setRecreateGmailDraft(true)
        setError(t('compose.draftConflict'))
      } else if (cause instanceof ApiClientError && cause.code === 'DELIVERY_UNKNOWN') {
        const details = cause.details
        const actionId = details && typeof details === 'object' && !Array.isArray(details)
          && typeof (details as { actionId?: unknown }).actionId === 'string'
          ? (details as { actionId: string }).actionId
          : undefined
        if (address.source === 'mailbox' && actionId) {
          setComposeDraft({ ...current, mailboxSendActionId: actionId, requestId })
          await draft.flush()
        }
        setError(t('compose.unknownDelivery'))
      } else if (address.source === 'mailbox' && emailMediaProblems(cause).length) {
        // A media refusal is before delivery. A corrected message can use a new key.
        setComposeDraft({ ...current, requestId: undefined })
        await draft.flush()
      } else {
        setError(cause instanceof ApiClientError && cause.code === 'DELIVERY_UNKNOWN'
          ? t('compose.deliveryCheck')
          : formErrorMessage(cause, t('compose.sendFailed')))
      }
    }
  }

  const startNewGmailDraft = () => {
    providerDraftRef.current = null
    setComposeDraft((current) => ({
      ...current, gmailDraftId: undefined, requestId: crypto.randomUUID(),
    }))
    setRecreateGmailDraft(false)
    setError(null)
  }

  const startNewEmailAfterUnknownDelivery = () => {
    // This is an explicit acknowledgement, never a retry. The old action and
    // its content are forgotten before navigation opens a blank composer.
    clearDraft()
    onStartNewEmail?.(crypto.randomUUID())
  }

  const undoGmailSend = async () => {
    const draftId = sent?.id ?? heldGmailSend?.draftId
    const actionId = activeHeldSend?.actionId
    if (!actionId && !draftId) return
    setUndoToastError(null)
    try {
      if (actionId) {
        await undo.mutateAsync({ actionId, draftId })
      } else if (draftId) {
        await undo.mutateAsync(draftId)
      }
    } catch (cause) {
      if (cause instanceof ApiClientError && (cause.status === 409 || cause.code === 'ALREADY_SENT')) {
        const already = t('compose.alreadySent')
        setError(already)
        setUndoToastError(already)
        return
      }
      const message = formErrorMessage(cause, t('compose.undoFailed'))
      setError(message)
      setUndoToastError(message)
      return
    }
    const freshRequestId = crypto.randomUUID()
    if (heldGmailSend || activeHeldSend) {
      setComposeDraft((current) => ({
        ...current,
        gmailHeldSend: undefined,
        heldSend: undefined,
        requestId: freshRequestId,
      }))
      await draft.flush()
    } else {
      setComposeDraft((current) => ({ ...current, requestId: freshRequestId }))
    }
    editedProviderDraftRef.current = false
    if (activeGmailDraftId) {
      if (address.source === 'gmail') {
        // This query is already bound to the original provider draft. Refetch
        // and hydrate directly so cached data with the same id cannot strand an
        // existing-draft composer on its pre-Undo content.
        await reloadGmailDraftAfterUndo(freshRequestId)
      }
      setSent(null)
      return
    }
    // Turn this Gmail draft back cleanly when applicable without dropping attachments/docs.
    if (address.source === 'gmail' && draftId) {
      hydratedDraftRef.current = null
      providerDraftRef.current = null
      setActiveGmailDraftId(draftId)
    }
    setSent(null)
  }

  return {
    startNewEmailAfterUnknownDelivery,
    startNewGmailDraft,
    submit,
    undoGmailSend,
  }
}
