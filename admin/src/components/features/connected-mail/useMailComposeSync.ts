import { useCallback, useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ConnectedMailComposeInputSchema,
  type ConnectedMailComposeInput,
  type ConnectedMailMessage,
  type MailComposeCardRecord,
} from '@nessie/schemas'
import type { useGmailDraft } from '../../../facades/gmail/hooks'
import { useGmailDraftStatus } from '../../../facades/gmail/hooks'
import {
  type ConnectedMailDraftResult,
  type MailAddress,
  useConnectedMailDraft,
  useConnectedMailDraftDetail,
  useMailboxSendActionStatus,
  useMailSendAction,
  useUpdateConnectedMailDraft,
} from '../../../facades/mail/hooks'
import { isFutureDate, mailComposeReplyHeaders, recipients, type MailComposeDraft } from './mail-compose-draft'
import { type useMailComposeAttachments } from './useMailComposeAttachments'

const AUTOSAVE_DEBOUNCE_MS = 1_500

type ComposeFilesState = ReturnType<typeof useMailComposeAttachments>['files']

export const useMailComposeSync = ({
  activeGmailDraftId,
  address,
  clearDraft,
  clearFileDraft,
  draft,
  files,
  providerDraft,
  replyReference,
  replyTo,
  sendPending,
  setSent,
}: {
  activeGmailDraftId: string | undefined
  address: MailAddress
  clearDraft: () => void
  clearFileDraft: () => void
  draft: {
    draft: MailComposeDraft
    flush: () => Promise<void>
    restored: boolean
    setDraft: (next: MailComposeDraft | ((current: MailComposeDraft) => MailComposeDraft)) => void
  }
  files: ComposeFilesState
  providerDraft: ReturnType<typeof useGmailDraft>
  replyReference?: Pick<MailComposeCardRecord, 'inReplyTo' | 'threadId'>
  replyTo?: ConnectedMailMessage
  sendPending: boolean
  setSent: (next: ConnectedMailDraftResult | null) => void
}) => {
  const { t } = useTranslation('mailConnections')
  const [autosaveStatus, setAutosaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const hydratedDraftRef = useRef<string | null>(null)
  const editedProviderDraftRef = useRef(false)
  const providerDraftRef = useRef<{ contentFingerprint: string; id: string } | null>(null)
  const lastAutosavedRef = useRef<string>('')

  const microsoftDraft = useConnectedMailDraftDetail(
    address,
    activeGmailDraftId,
    address.source === 'microsoft' && Boolean(activeGmailDraftId),
  )
  const createDraft = useConnectedMailDraft(address)
  const updateDraft = useUpdateConnectedMailDraft(address)
  const mailboxAction = useMailboxSendActionStatus(
    address,
    address.source === 'mailbox' ? draft.draft.mailboxSendActionId : undefined,
  )
  const activeHeldSend = draft.draft.heldSend
  const universalSendAction = useMailSendAction(activeHeldSend?.actionId)
  const heldGmailSend = address.source === 'gmail' ? draft.draft.gmailHeldSend : undefined
  const recoverableGmailDraftId = address.source === 'gmail' && !activeGmailDraftId && !heldGmailSend
    ? draft.draft.gmailDraftId
    : undefined
  const gmailActionId = heldGmailSend?.draftId ?? activeGmailDraftId ?? recoverableGmailDraftId ?? null
  const gmailActionStatus = useGmailDraftStatus(gmailActionId)

  const { setDraft: setComposeDraft } = draft
  const refetchGmailAction = gmailActionStatus.refetch
  const refetchUniversalAction = universalSendAction.refetch

  const pendingSendAfter =
    universalSendAction.data?.sendAfter
    ?? activeHeldSend?.sendAfter
    ?? gmailActionStatus.data?.sendAfter
    ?? heldGmailSend?.sendAfter
  const [, setSendAfterTick] = useState(0)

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
        ...current,
        gmailHeldSend: { draftId: action.id, sendAfter: action.sendAfter! },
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
  }, [clearDraft, gmailActionStatus.data, heldGmailSend, setComposeDraft, setSent])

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
  }, [activeHeldSend, clearDraft, files, setComposeDraft, setSent, universalSendAction.data])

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
      bcc: providerDraft.data.bcc.join(', '),
      body: providerDraft.data.body,
      cc: providerDraft.data.cc.join(', '),
      subject: providerDraft.data.subject,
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
    if (!editedProviderDraftRef.current || activeHeldSend || heldGmailSend || sendPending) return
    if (files.isUploading || files.staged.some((file) => file.status === 'error')) return
    const valid = buildComposeInput(draft.draft)
    if (!valid) return
    const serialized = JSON.stringify(valid)
    if (serialized === lastAutosavedRef.current) return

    const timer = window.setTimeout(() => {
      if (createDraft.isPending || updateDraft.isPending || sendPending) return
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
    sendPending,
    setComposeDraft,
    updateDraft,
  ])

  const reloadGmailDraftAfterUndo = async (freshRequestId: string) => {
    const refreshed = await providerDraft.refetch()
    if (!refreshed.data) throw new Error(t('compose.draftReloadFailed'))
    clearFileDraft()
    hydratedDraftRef.current = refreshed.data.id
    providerDraftRef.current = {
      contentFingerprint: refreshed.data.contentFingerprint,
      id: refreshed.data.id,
    }
    setComposeDraft({
      bcc: refreshed.data.bcc.join(', '),
      body: refreshed.data.body,
      cc: refreshed.data.cc.join(', '),
      requestId: freshRequestId,
      subject: refreshed.data.subject,
      to: refreshed.data.to.join(', '),
    })
  }

  return {
    activeHeldSend,
    autosaveStatus,
    createDraft,
    editedProviderDraftRef: editedProviderDraftRef as MutableRefObject<boolean>,
    gmailActionId,
    gmailActionStatus,
    heldGmailSend,
    hydratedDraftRef: hydratedDraftRef as MutableRefObject<string | null>,
    lastAutosavedRef: lastAutosavedRef as MutableRefObject<string>,
    mailboxAction,
    microsoftDraft,
    providerDraftRef: providerDraftRef as MutableRefObject<{ contentFingerprint: string; id: string } | null>,
    refetchGmailAction,
    reloadGmailDraftAfterUndo,
    setAutosaveStatus,
    universalSendAction,
    updateDraft,
  }
}
