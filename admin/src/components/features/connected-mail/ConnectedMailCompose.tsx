import { GmailDraftReadState } from './GmailDraftReadState'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  ConnectedMailComposeInputSchema,
  type ConnectedMailAccountRecord,
  type ConnectedMailComposeInput,
  type ConnectedMailMessage,
  type MailReplyMode,
  type MailComposeCardRecord,
} from '@nessie/schemas'

import { draftKey, useDraft } from '../../../hooks/useDraft'
import { formatBytes } from '../../../lib/upload-xhr'
import { emailMediaProblems, useEmailMediaCheck } from '../../shared/email-composer/use-email-media-check'
import { Icon } from '../../primitives/icons'
import { useEmailComposerMedia } from '../comms/useEmailComposerMedia'
import { ComposerAttachments } from '../channels/ComposerAttachments'
import { ComposerAttachButton } from '../channels/DraftComposerAttachments'
import { ConnectedMailComposerFields } from './ConnectedMailComposerFields'
import {
  type ConnectedMailDraftResult,
  type MailAddress,
  useConnectedMailDraft,
  useConnectedMailDraftDetail,
  useConnectedMailSend,
  useConnectedMailUndo,
  useMailboxSendActionStatus,
  useMailSendAction,
  useUpdateConnectedMailDraft,
} from '../../../facades/mail/hooks'
import { useGmailDraft, useGmailDraftStatus } from '../../../facades/gmail/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { AttachFromDocumentsDialog } from './AttachFromDocumentsDialog'
import { GmailSendOutcomePanel, type GmailSendOutcome } from './GmailSendOutcomePanel'
import { GmailUnsupportedDraftPanel } from './GmailUnsupportedDraftPanel'
import { deriveMailSendOutcome } from './mail-send-outcome'
import { MailUndoSendToast } from './MailUndoSendToast'
import { useMailComposeAttachments } from './useMailComposeAttachments'

import {
  emptyDraft,
  initialMailForwardDraft,
  initialMailReplyDraft,
  mailComposeReplyHeaders,
  isFutureDate,
  recipients,
  reviveMailComposeDraft,
  type MailComposeDraft,
  type RecipientErrors,
  type RecipientField,
  validateMailComposeRecipients,
} from './mail-compose-draft'

export {
  reviveMailComposeDraft,
  validateMailComposeRecipients,
  type MailComposeDraft,
} from './mail-compose-draft'

const HOLD_WINDOW_MS = 15_000
const AUTOSAVE_DEBOUNCE_MS = 1_500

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
  const [autosaveStatus, setAutosaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle')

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

  const draft = useDraft(activeGmailDraftId ? null : draftKey('mail-compose', `${principalScope}:${address.source}:${address.accountId}:${identity}`), {
    initial,
    // A reply's prefilled To/subject is a baseline, not an edited draft. The
    // draft primitive must therefore still hydrate a saved held-send action.
    isEmpty: (value) => !value.gmailDraftId && !value.gmailHeldSend && !value.heldSend && !value.mailboxSendActionId
      && !value.attachments?.length && !value.attachedDocuments?.length && !value.forwardedAttachments?.length
      && !value.mailboxSendNeedsCheck && !value.requestId
      && value.to === initial.to && value.cc === initial.cc && value.bcc === initial.bcc
      && value.subject === initial.subject && value.body === initial.body,
    revive: reviveMailComposeDraft,
  })

  const providerDraft = useGmailDraft(address.source === 'gmail' && activeGmailDraftId ? activeGmailDraftId : null)
  const microsoftDraft = useConnectedMailDraftDetail(
    address,
    activeGmailDraftId,
    address.source === 'microsoft' && Boolean(activeGmailDraftId),
  )

  const { files, clearFileDraft } = useMailComposeAttachments({
    accountId: address.accountId,
    draft,
    gmailDraftId: activeGmailDraftId,
    principalScope,
    providerFiles: providerDraft.data?.attachments,
  })
  const createDraft = useConnectedMailDraft(address)
  const updateDraft = useUpdateConnectedMailDraft(address)
  const send = useConnectedMailSend(address)
  const undo = useConnectedMailUndo(address)
  const mailboxAction = useMailboxSendActionStatus(
    address, address.source === 'mailbox' ? draft.draft.mailboxSendActionId : undefined,
  )
  const activeHeldSend = draft.draft.heldSend
  const universalSendAction = useMailSendAction(activeHeldSend?.actionId)
  const [sent, setSent] = useState<ConnectedMailDraftResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [recipientErrors, setRecipientErrors] = useState<RecipientErrors>({})
  const hydratedDraftRef = useRef<string | null>(null)
  const consumedNewComposeRef = useRef(false)
  const editedProviderDraftRef = useRef(false)
  const providerDraftRef = useRef<{ contentFingerprint: string; id: string } | null>(null)
  const lastAutosavedRef = useRef<string>('')
  const existingProviderDraft =
    (address.source === 'gmail' || address.source === 'microsoft') && Boolean(activeGmailDraftId)
  const unsupportedProviderDraft = address.source === 'gmail' && existingProviderDraft && providerDraft.data?.editable === false
  const [recreateGmailDraft, setRecreateGmailDraft] = useState(false)
  const heldGmailSend = address.source === 'gmail' ? draft.draft.gmailHeldSend : undefined
  // A persisted create can recover an owner-only Undo doorway, never resend.
  const recoverableGmailDraftId = address.source === 'gmail' && !activeGmailDraftId && !heldGmailSend
    ? draft.draft.gmailDraftId
    : undefined
  // A chat doorway has its durable draft identity in the route rather than
  // localStorage. It must recover the same held action after a reload too.
  const gmailActionId = heldGmailSend?.draftId ?? activeGmailDraftId ?? recoverableGmailDraftId ?? null
  const gmailActionStatus = useGmailDraftStatus(gmailActionId)
  // `useDraft`/`useQuery` hand back a fresh result object every render, so the effects below take the stable callbacks.
  const { clear: clearComposeDraft, setDraft: setComposeDraft } = draft, refetchGmailAction = gmailActionStatus.refetch
  const clearDraft = useCallback(() => { clearComposeDraft(); clearFileDraft() }, [clearComposeDraft, clearFileDraft])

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
    lastAutosavedRef.current = ''
    setRecreateGmailDraft(false)
    setSent(null)
    setError(null)
    setUndoToastError(null)
    setAutosaveStatus('idle')
    setRecipientErrors({})
  }, [address.accountId, address.source, forwardMessage?.id, gmailDraftId, replyTo?.id])

  // A held action is never a resend instruction. Its timer only refreshes the
  // content-free action state: an overdue send stays locked until the server
  // says whether it dispatched, sent, or became delivery-unknown.
  const pendingSendAfter =
    universalSendAction.data?.sendAfter
    ?? activeHeldSend?.sendAfter
    ?? gmailActionStatus.data?.sendAfter
    ?? heldGmailSend?.sendAfter
  const [, setSendAfterTick] = useState(0)
  const refetchUniversalAction = universalSendAction.refetch
  useEffect(() => {
    if (!pendingSendAfter) return
    const delay = Date.parse(pendingSendAfter) - Date.now()
    if (!Number.isFinite(delay) || delay <= 0) return
    const timer = window.setTimeout(() => {
      setSendAfterTick((tick) => tick + 1)
      if (gmailActionId) void refetchGmailAction()
      if (activeHeldSend?.actionId) void refetchUniversalAction()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [activeHeldSend?.actionId, gmailActionId, pendingSendAfter, refetchGmailAction, refetchUniversalAction])

  useEffect(() => {
    const action = gmailActionStatus.data
    if (!action) return
    if (action.state === 'sending' && action.sendAfter && isFutureDate(action.sendAfter) && !heldGmailSend) {
      setComposeDraft((current) => ({
        ...current, gmailHeldSend: { draftId: action.id, sendAfter: action.sendAfter! },
      }))
      return
    }
    if (action.state === 'draft' && heldGmailSend) {
      setComposeDraft((current) => ({ ...current, gmailHeldSend: undefined }))
      return
    }
    if (action.state === 'sent') {
      clearDraft()
      setSent({ id: action.id, status: 'sent' })
    }
    if (action.state === 'discarded') {
      clearDraft()
    }
  }, [clearDraft, gmailActionStatus.data, heldGmailSend, setComposeDraft])

  useEffect(() => {
    const universal = universalSendAction.data
    if (!universal || !activeHeldSend) return
    if (universal.state === 'sent') {
      clearDraft()
      files.clearStaged()
      setSent({ actionId: activeHeldSend.actionId, id: activeHeldSend.actionId, status: 'sent' })
    } else if (universal.state === 'cancelled') {
      setComposeDraft((current) => ({
        ...current,
        gmailHeldSend: undefined,
        heldSend: undefined,
        requestId: crypto.randomUUID(),
      }))
    }
  }, [activeHeldSend, clearDraft, files, setComposeDraft, universalSendAction.data])

  // Provider draft content is editable, but it is not a local unsent draft:
  // never copy it into localStorage when a doorway opens an existing Gmail/M365 draft.
  useEffect(() => {
    if (
      !providerDraft.data
      || providerDraft.data.id !== activeGmailDraftId
      || draft.restored
      || editedProviderDraftRef.current
      || hydratedDraftRef.current === providerDraft.data.id
    ) return
    hydratedDraftRef.current = providerDraft.data.id
    providerDraftRef.current = {
      contentFingerprint: providerDraft.data.contentFingerprint,
      id: providerDraft.data.id,
    }
    setComposeDraft({
      bcc: providerDraft.data.bcc.join(', '), body: providerDraft.data.body,
      cc: providerDraft.data.cc.join(', '), subject: providerDraft.data.subject,
      to: providerDraft.data.to.join(', '),
    })
  }, [activeGmailDraftId, draft.restored, providerDraft.data, setComposeDraft])

  useEffect(() => {
    if (
      address.source !== 'microsoft'
      || !microsoftDraft.data
      || microsoftDraft.data.id !== activeGmailDraftId
      || draft.restored
      || editedProviderDraftRef.current
      || hydratedDraftRef.current === microsoftDraft.data.id
    ) return
    hydratedDraftRef.current = microsoftDraft.data.id
    providerDraftRef.current = {
      contentFingerprint: microsoftDraft.data.contentFingerprint ?? '',
      id: microsoftDraft.data.id,
    }
    setComposeDraft({
      bcc: (microsoftDraft.data.bcc ?? []).join(', '),
      body: microsoftDraft.data.body ?? '',
      cc: (microsoftDraft.data.cc ?? []).join(', '),
      subject: microsoftDraft.data.subject ?? '',
      to: (microsoftDraft.data.to ?? []).join(', '),
    })
  }, [activeGmailDraftId, address.source, draft.restored, microsoftDraft.data, setComposeDraft])

  const buildComposeInput = useCallback((current: MailComposeDraft): ConnectedMailComposeInput | null => {
    const documentIds = current.attachedDocuments?.map((doc) => doc.id) ?? []
    const forwarded = current.forwardedAttachments?.map((item) => ({
      accountId: item.accountId,
      attachmentIndex: item.attachmentIndex,
      ...(item.folder ? { folder: item.folder } : {}),
      messageId: item.messageId,
      source: item.source,
      threadId: item.threadId,
    })) ?? []
    const candidate = {
      attachmentIds: files.attachmentIds,
      bcc: recipients(current.bcc),
      body: current.body,
      cc: recipients(current.cc),
      ...(documentIds.length > 0 ? { documentIds } : {}),
      format: 'rich' as const,
      ...(forwarded.length > 0 ? { forwardedAttachments: forwarded } : {}),
      ...(typeof current.includeSignature === 'boolean' ? { includeSignature: current.includeSignature } : {}),
      ...(address.source === 'gmail' ? {
        retainedAttachmentFingerprints: files.staged
          .flatMap((file) => file.emailFileFingerprint ? [file.emailFileFingerprint] : []),
      } : {}),
      ...mailComposeReplyHeaders(replyTo, replyReference),
      subject: current.subject,
      to: recipients(current.to),
    }
    const parsed = ConnectedMailComposeInputSchema.safeParse(candidate)
    return parsed.success ? parsed.data : null
  }, [address.source, files.attachmentIds, files.staged, replyReference, replyTo])

  // Debounced autosave to provider drafts for Gmail and Microsoft 365.
  useEffect(() => {
    if (address.source !== 'gmail' && address.source !== 'microsoft') return
    if (!editedProviderDraftRef.current || activeHeldSend || heldGmailSend || sent) return
    if (files.isUploading || files.staged.some((file) => file.status === 'error')) return
    const valid = buildComposeInput(draft.draft)
    if (!valid) return
    const serialized = JSON.stringify(valid)
    if (serialized === lastAutosavedRef.current) return

    const timer = window.setTimeout(() => {
      if (createDraft.isPending || updateDraft.isPending || send.isPending) return
      const existingDraftId = providerDraftRef.current?.id ?? draft.draft.gmailDraftId ?? activeGmailDraftId
      setAutosaveStatus('saving')
      const savePromise = existingDraftId
        ? updateDraft.mutateAsync({ draftId: existingDraftId, input: valid })
        : createDraft.mutateAsync({
            ...valid,
            idempotencyKey: draft.draft.requestId ?? crypto.randomUUID(),
          })
      void savePromise
        .then((saved) => {
          lastAutosavedRef.current = serialized
          providerDraftRef.current = {
            contentFingerprint: saved.contentFingerprint ?? '',
            id: saved.id,
          }
          setComposeDraft((prev) => ({
            ...prev,
            gmailDraftId: saved.id,
            requestId: prev.requestId ?? crypto.randomUUID(),
          }))
          setAutosaveStatus('saved')
        })
        .catch(() => {
          setAutosaveStatus('idle')
        })
    }, AUTOSAVE_DEBOUNCE_MS)

    return () => window.clearTimeout(timer)
  }, [
    activeGmailDraftId,
    activeHeldSend,
    address.source,
    buildComposeInput,
    createDraft,
    draft.draft,
    files.isUploading,
    files.staged,
    heldGmailSend,
    send.isPending,
    sent,
    setComposeDraft,
    updateDraft,
  ])

  const updateComposeDraft = (next: MailComposeDraft | ((current: MailComposeDraft) => MailComposeDraft)) => {
    editedProviderDraftRef.current = true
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

  const submit = async () => {
    if (mediaReview.blocked) return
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
      ...(address.source === 'gmail' ? { retainedAttachmentFingerprints: files.staged
        .flatMap((file) => file.emailFileFingerprint ? [file.emailFileFingerprint] : []) } : {}),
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
        const refreshed = await providerDraft.refetch()
        if (!refreshed.data) throw new Error(t('compose.draftReloadFailed'))
        clearFileDraft()
        hydratedDraftRef.current = refreshed.data.id
        providerDraftRef.current = {
          contentFingerprint: refreshed.data.contentFingerprint,
          id: refreshed.data.id,
        }
        setComposeDraft({
          bcc: refreshed.data.bcc.join(', '), body: refreshed.data.body,
          cc: refreshed.data.cc.join(', '), requestId: freshRequestId,
          subject: refreshed.data.subject, to: refreshed.data.to.join(', '),
        })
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

  const sentConfirmation = deriveMailSendOutcome({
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
  const showUndoToast = Boolean(
    activeHeldSend
    && isFutureDate(activeHeldSend.sendAfter)
    && universalSendAction.data?.state !== 'sent'
    && universalSendAction.data?.state !== 'cancelled',
  )
  const composerLocked = !account.canSend || gmailActionLocked || mailboxSendLocked || showUndoToast
    || send.isPending || createDraft.isPending || updateDraft.isPending
  const mediaReview = useEmailMediaCheck(!sentConfirmation && account.canSend ? media?.check : undefined,
    draft.draft.body, send.error)

  const toastPortal = showUndoToast && activeHeldSend ? (
    <MailUndoSendToast
      errorMessage={undoToastError}
      onDismiss={() => setComposeDraft((current) => ({ ...current, heldSend: undefined }))}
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

  // A provider-owned Gmail/Microsoft draft is never an empty editable form. Its live
  // content must arrive first, and a late refetch may not replace words the
  // person has already started editing.
  if (address.source === 'gmail' && existingProviderDraft && hydratedDraftRef.current !== activeGmailDraftId) {
    return <GmailDraftReadState failed={providerDraft.isError} onOpenSettings={onOpenSettings}
      onRetry={() => void providerDraft.refetch()} />
  }
  if (address.source === 'microsoft' && existingProviderDraft && hydratedDraftRef.current !== activeGmailDraftId) {
    return <GmailDraftReadState failed={microsoftDraft.isError} onOpenSettings={onOpenSettings}
      onRetry={() => void microsoftDraft.refetch()} />
  }
  if (unsupportedProviderDraft && providerDraft.data) return <GmailUnsupportedDraftPanel
    attachments={providerDraft.data.attachments} reason={providerDraft.data.unsupportedReason}
  />

  const attachedDocuments = draft.draft.attachedDocuments ?? []
  const forwardedFiles = draft.draft.forwardedAttachments ?? []
  const existingDocIds = new Set(attachedDocuments.map((doc) => doc.id))

  return (
    <form className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[var(--page-gutter)] py-4" noValidate
      onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <ConnectedMailComposerFields
        accountAddress={account.address}
        accounts={accounts}
        address={address}
        attachments={(
          <div className="grid gap-2">
            <ComposerAttachments attachments={files} disabled={composerLocked} />
            {attachedDocuments.length > 0 ? (
              <div className="flex flex-wrap gap-1.5" data-testid="attached-nessie-documents">
                {attachedDocuments.map((doc) => (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--sep)] bg-[color:var(--surface)] px-2.5 py-1 text-xs text-[color:var(--tx)]"
                    key={doc.id}
                  >
                    <Icon name="fileText" size="xs" />
                    <span className="max-w-[14rem] truncate">{doc.title}</span>
                    {!composerLocked ? (
                      <button
                        aria-label={t('compose.removeAttachedDocument', { title: doc.title })}
                        className="text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                        onClick={() =>
                          updateComposeDraft((current) => ({
                            ...current,
                            attachedDocuments: (current.attachedDocuments ?? []).filter((d) => d.id !== doc.id),
                          }))
                        }
                        type="button"
                      >
                        <Icon name="x" size="xs" />
                      </button>
                    ) : null}
                  </span>
                ))}
              </div>
            ) : null}
            {forwardedFiles.length > 0 ? (
              <div className="flex flex-wrap gap-1.5" data-testid="forwarded-mail-attachments">
                {forwardedFiles.map((file) => (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--sep)] bg-[color:var(--panel)] px-2.5 py-1 text-xs text-[color:var(--tx)]"
                    key={`${file.messageId}:${file.attachmentIndex}`}
                  >
                    <Icon name="paperclip" size="xs" />
                    <span className="max-w-[14rem] truncate">{file.filename}</span>
                    <span className="text-[color:var(--tx3)]">{formatBytes(file.sizeBytes)}</span>
                    {!composerLocked ? (
                      <button
                        aria-label={t('compose.removeForwardedAttachment', { filename: file.filename })}
                        className="text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                        onClick={() =>
                          updateComposeDraft((current) => ({
                            ...current,
                            forwardedAttachments: (current.forwardedAttachments ?? []).filter(
                              (entry) => entry.messageId !== file.messageId || entry.attachmentIndex !== file.attachmentIndex,
                            ),
                          }))
                        }
                        type="button"
                      >
                        <Icon name="x" size="xs" />
                      </button>
                    ) : null}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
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
      {replyTo ? <p className="text-xs text-[color:var(--tx3)]">{t('compose.replyingTo', { sender: replyTo.from ?? t('compose.thisMessage') })}</p> : null}
      {gmailActionStatus.isError ? <p aria-live="polite" className="text-sm text-[color:var(--danger)]" data-testid="gmail-action-status-error">{t('compose.deliveryCheck')} <button className="font-semibold text-[color:var(--accent)]" onClick={() => void refetchGmailAction()} type="button">{t('compose.retry')}</button></p> : null}
      {mailboxAction.data?.state === 'delivery_unknown' ? <p aria-live="polite" className="text-sm text-[color:var(--danger)]" data-testid="mailbox-delivery-unknown">{t('compose.deliveryUnknown')}</p> : null}
      {error ? <p aria-live="polite" className="text-sm text-[color:var(--danger)]">{error}</p> : null}
      {recreateGmailDraft ? <button className="admin-button admin-button-secondary" onClick={startNewGmailDraft} type="button">{t('compose.newGmailDraft')}</button> : null}
      {!account.canSend ? <p className="text-sm text-[color:var(--tx2)]">{t('compose.cannotSend')} {onOpenSettings ? <button className="font-semibold text-[color:var(--accent)]" onClick={onOpenSettings} type="button">{t('mail.openSettings')}</button> : t('compose.checkSettings')}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <ComposerAttachButton disabled={composerLocked} files={files} testId="mail-compose-file-input" />
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={composerLocked || existingDocIds.size >= 10}
          onClick={() => setAttachDocsOpen(true)}
          type="button"
        >
          <Icon name="fileText" size="sm" />
          <span>{t('compose.attachFromDocuments')}</span>
        </button>
        <button className="admin-button admin-button-primary" disabled={composerLocked || mediaReview.blocked
          || files.isUploading || files.staged.some((file) => file.status === 'error')} type="submit">
          {send.isPending ? t('compose.sending') : t('compose.send')}
        </button>
        {autosaveStatus !== 'idle' ? (
          <span className="ml-auto text-xs text-[color:var(--tx3)]">
            {autosaveStatus === 'saving' ? t('compose.savingDraft') : t('compose.draftSaved')}
          </span>
        ) : null}
      </div>

      <AttachFromDocumentsDialog
        existingDocumentIds={existingDocIds}
        onAttach={(doc) =>
          updateComposeDraft((current) => ({
            ...current,
            attachedDocuments: [...(current.attachedDocuments ?? []), doc],
          }))
        }
        onClose={() => setAttachDocsOpen(false)}
        open={attachDocsOpen}
      />

      {toastPortal}
    </form>
  )
}
