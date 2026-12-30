import { useCallback, useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  ConnectedMailComposeInputSchema,
  type ConnectedMailComposeInput,
  type ConnectedMailMessage,
  type MailComposeCardRecord,
  type MailDelivery,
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
import { connectedMailKeys } from '../../../facades/mail/keys'
import { buildMailComposePayload, isFutureDate, mailComposeReplyHeaders, type MailComposeDraft } from './mail-compose-draft'
import { type useMailComposeAttachments } from './useMailComposeAttachments'

const AUTOSAVE_DEBOUNCE_MS = 1_500

type ComposeFilesState = ReturnType<typeof useMailComposeAttachments>['files']

export const useMailComposeSync = ({
  activeGmailDraftId,
  address,
  clearDraft,
  draft,
  files,
  providerDraft,
  replyReference,
  replyTo,
  restoredRequestId,
  sendPending,
  setError,
  setSent,
}: {
  activeGmailDraftId: string | undefined
  address: MailAddress
  clearDraft: () => void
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
  restoredRequestId?: string
  sendPending: boolean
  setError: (next: string) => void
  setSent: (next: ConnectedMailDraftResult | null) => void
}) => {
  const { t } = useTranslation(['mailConnections', 'inbox'])
  const queryClient = useQueryClient()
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
    }, delay + 50)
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

  // The email is open to edit and send again, so its writer has to know why it is back.
  const sayWhyNotSent = useCallback((delivery: MailDelivery | undefined) => {
    if (!delivery?.reason) return
    setError(t('compose.notSent', { reason: t(`alertRow.mailDelivery.reason.${delivery.reason}`, { ns: 'inbox' }) }))
  }, [setError, t])

  useEffect(() => {
    const universal = universalSendAction.data
    if (!universal || !activeHeldSend) return
    if (universal.state === 'sent') {
      clearDraft()
      files.clearStaged()
      setSent({ actionId: activeHeldSend.actionId, id: activeHeldSend.actionId, status: 'sent' })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.unifiedThreadLists() })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.threadLists(address) })
    } else if (universal.state === 'cancelled' || universal.state === 'ready') {
      setComposeDraft((current) => ({
        ...current,
        gmailHeldSend: undefined,
        heldSend: undefined,
        requestId: crypto.randomUUID(),
      }))
      if (universal.state === 'ready') sayWhyNotSent(universal.delivery)
    }
  }, [activeHeldSend, address, clearDraft, files, queryClient, sayWhyNotSent, setComposeDraft, setSent,
    universalSendAction.data])

  useEffect(() => {
    if (mailboxAction.data?.state === 'ready') sayWhyNotSent(mailboxAction.data.delivery)
  }, [mailboxAction.data, sayWhyNotSent])

  const hydrateDraft = useCallback((
    sourceDraft: {
      bcc?: string[]
      body?: string
      cc?: string[]
      contentFingerprint?: string
      id: string
      subject?: string
      to?: string[]
    },
    requestId?: string,
  ) => {
    hydratedDraftRef.current = sourceDraft.id
    providerDraftRef.current = { contentFingerprint: sourceDraft.contentFingerprint ?? '', id: sourceDraft.id }
    setComposeDraft({
      bcc: (sourceDraft.bcc ?? []).join(', '),
      body: sourceDraft.body ?? '',
      cc: (sourceDraft.cc ?? []).join(', '),
      ...(requestId ? { requestId } : {}),
      subject: sourceDraft.subject ?? '',
      to: (sourceDraft.to ?? []).join(', '),
    })
  }, [setComposeDraft])

  // Provider draft content is editable, but it is not a local unsent draft:
  // never copy it into localStorage when a doorway opens an existing Gmail/M365 draft.
  const gmailDraftMismatch = providerDraft.isSuccess && (
    !providerDraft.data || providerDraft.data.id !== activeGmailDraftId
    || providerDraft.data.connectionId !== address.accountId
    || providerDraft.data.state !== 'draft'
  )
  useEffect(() => {
    if (
      !providerDraft.data
      || !providerDraft.isSuccess
      || providerDraft.isFetching
      || gmailDraftMismatch
      || draft.restored
      || editedProviderDraftRef.current
      || hydratedDraftRef.current === providerDraft.data.id
    ) return
    hydrateDraft(providerDraft.data, restoredRequestId)
  }, [draft.restored, gmailDraftMismatch, hydrateDraft, providerDraft.data, providerDraft.isFetching,
    providerDraft.isSuccess, restoredRequestId])

  useEffect(() => {
    if (
      address.source !== 'microsoft'
      || !microsoftDraft.data
      || microsoftDraft.data.id !== activeGmailDraftId
      || draft.restored
      || editedProviderDraftRef.current
      || hydratedDraftRef.current === microsoftDraft.data.id
    ) return
    hydrateDraft(microsoftDraft.data)
  }, [activeGmailDraftId, address.source, draft.restored, hydrateDraft, microsoftDraft.data])

  const buildComposeInput = useCallback((current: MailComposeDraft): ConnectedMailComposeInput | null => {
    const parsed = ConnectedMailComposeInputSchema.safeParse(buildMailComposePayload({
      attachmentIds: files.attachmentIds,
      draft: current,
      replyHeaders: mailComposeReplyHeaders(replyTo, replyReference),
      source: address.source,
      staged: files.staged,
    }))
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

  return {
    activeHeldSend,
    autosaveStatus,
    createDraft,
    editedProviderDraftRef: editedProviderDraftRef as MutableRefObject<boolean>,
    gmailActionId,
    gmailActionStatus,
    gmailDraftMismatch,
    heldGmailSend,
    hydratedDraftRef: hydratedDraftRef as MutableRefObject<string | null>,
    lastAutosavedRef: lastAutosavedRef as MutableRefObject<string>,
    mailboxAction,
    microsoftDraft,
    providerDraftRef: providerDraftRef as MutableRefObject<{ contentFingerprint: string; id: string } | null>,
    refetchGmailAction,
    setAutosaveStatus,
    universalSendAction,
    updateDraft,
  }
}
