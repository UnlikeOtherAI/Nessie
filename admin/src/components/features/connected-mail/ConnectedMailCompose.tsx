import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  ConnectedMailComposeInputSchema,
  type ConnectedMailAccountRecord,
  type ConnectedMailMessage,
  type MailReplyMode,
  type MailComposeCardRecord,
} from '@nessie/schemas'

import { draftKey, useDraft } from '../../../navigation/useDraft'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { ComposerAttachments } from '../channels/ComposerAttachments'
import { ComposerAttachButton } from '../channels/DraftComposerAttachments'
import { MailComposeSignatureRow } from '../email-signatures/MailComposeSignatureRow'
import {
  type ConnectedMailDraftResult,
  type MailAddress,
  useConnectedMailDraft,
  useConnectedMailSend,
  useConnectedMailUndo,
  useMailboxSendActionStatus,
  useUpdateConnectedMailDraft,
} from '../../../facades/mail/hooks'
import { useGmailDraft, useGmailDraftStatus } from '../../../facades/gmail/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { GmailSendOutcomePanel, type GmailSendOutcome } from './GmailSendOutcomePanel'
import { GmailUnsupportedDraftPanel } from './GmailUnsupportedDraftPanel'
import { deriveMailSendOutcome } from './mail-send-outcome'
import { useMailComposeAttachments } from './useMailComposeAttachments'

import {
  emptyDraft,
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

type ConnectedMailComposeProps = {
  account: ConnectedMailAccountRecord
  address: MailAddress
  composeId?: string
  /** A chat route can hand its currently edited fields into this shared composer. */
  initialDraft?: MailComposeDraft
  newCompose?: boolean
  onNewComposeReady?: () => void
  onSent: () => void
  onStartNewEmail?: (composeId: string) => void
  onOpenSettings?: () => void
  gmailDraftId?: string
  replyTo?: ConnectedMailMessage
  replyMode?: MailReplyMode
  replyReference?: Pick<MailComposeCardRecord, 'inReplyTo' | 'threadId'>
}

export const ConnectedMailCompose = ({
  account, address, composeId, gmailDraftId, initialDraft, newCompose,
  onNewComposeReady, onOpenSettings, onSent, onStartNewEmail,
  replyTo, replyMode = 'sender', replyReference,
}: ConnectedMailComposeProps) => {
  const { t } = useTranslation('mailConnections')
  const { me } = useAuthSession()
  const principalScope = me ? `${me.user.id}:${me.context.organizationId}` : 'unresolved-session'
  const [activeGmailDraftId, setActiveGmailDraftId] = useState<string | undefined>(gmailDraftId)
  const identity = activeGmailDraftId ? `gmail-draft:${activeGmailDraftId}` : composeId ? `new:${composeId}`
    : replyTo ? `${replyMode === 'all' ? 'reply-all' : 'reply'}:${replyTo.id}` : 'new:default'
  const initial = useMemo<MailComposeDraft>(() => initialDraft ?? (!composeId && replyTo
    ? initialMailReplyDraft(replyTo, account.address, replyMode)
    : emptyDraft), [account.address, composeId, initialDraft, replyMode, replyTo])
  const providerDraft = useGmailDraft(address.source === 'gmail' && activeGmailDraftId ? activeGmailDraftId : null)
  const draft = useDraft(activeGmailDraftId ? null : draftKey('mail-compose', `${principalScope}:${address.source}:${address.accountId}:${identity}`), {
    initial,
    // A reply's prefilled To/subject is a baseline, not an edited draft. The
    // draft primitive must therefore still hydrate a saved held-send action.
    isEmpty: (value) => !value.gmailDraftId && !value.gmailHeldSend && !value.mailboxSendActionId
      && !value.attachments?.length
      && !value.mailboxSendNeedsCheck && !value.requestId
      && value.to === initial.to && value.cc === initial.cc && value.bcc === initial.bcc
      && value.subject === initial.subject && value.body === initial.body,
    revive: reviveMailComposeDraft,
  })
  const { files, clearFileDraft } = useMailComposeAttachments({ draft, gmailDraftId: activeGmailDraftId,
    principalScope, accountId: address.accountId, providerFiles: providerDraft.data?.attachments })
  const createDraft = useConnectedMailDraft(address)
  const updateDraft = useUpdateConnectedMailDraft(address)
  const send = useConnectedMailSend(address)
  const undo = useConnectedMailUndo(address)
  const mailboxAction = useMailboxSendActionStatus(
    address, address.source === 'mailbox' ? draft.draft.mailboxSendActionId : undefined,
  )
  const [sent, setSent] = useState<ConnectedMailDraftResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [recipientErrors, setRecipientErrors] = useState<RecipientErrors>({})
  const hydratedDraftRef = useRef<string | null>(null)
  const consumedNewComposeRef = useRef(false)
  const editedProviderDraftRef = useRef(false)
  const providerDraftRef = useRef<{ contentFingerprint: string; id: string } | null>(null)
  const existingProviderDraft = address.source === 'gmail' && Boolean(activeGmailDraftId)
  const unsupportedProviderDraft = existingProviderDraft && providerDraft.data?.editable === false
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
    setRecreateGmailDraft(false)
    setSent(null)
    setError(null)
    setRecipientErrors({})
  }, [address.accountId, address.source, gmailDraftId, replyTo?.id])

  // A held action is never a resend instruction. Its timer only refreshes the
  // content-free action state: an overdue send stays locked until the server
  // says whether it dispatched, sent, or became delivery-unknown.
  //
  // The window is read from the status the server reports as well as from
  // the locally held send, and the timer also bumps a tick: the outcome is
  // derived from the clock at render time (`deriveMailSendOutcome`), and a
  // refetch whose payload is structurally identical does not re-render on
  // its own, so without the tick a queued send stayed "queued" after its
  // window had passed. (It used to re-derive only because an unrelated 15 s
  // session poll re-rendered the whole tree.)
  const pendingSendAfter = gmailActionStatus.data?.sendAfter ?? heldGmailSend?.sendAfter
  const [, setSendAfterTick] = useState(0)
  useEffect(() => {
    if (!pendingSendAfter) return
    const delay = Date.parse(pendingSendAfter) - Date.now()
    if (!Number.isFinite(delay) || delay <= 0) return
    const timer = window.setTimeout(() => {
      setSendAfterTick((tick) => tick + 1)
      void refetchGmailAction()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [pendingSendAfter, refetchGmailAction])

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

  // Provider draft content is editable, but it is not a local unsent draft:
  // never copy it into localStorage when a doorway opens an existing Gmail draft.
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

  const updateComposeDraft = (next: MailComposeDraft | ((current: MailComposeDraft) => MailComposeDraft)) => {
    editedProviderDraftRef.current = true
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
    setError(null)
    if (files.isUploading || files.staged.some((file) => file.status === 'error')) return
    if (!account.canSend) {
      setError(t('compose.sendUnavailable'))
      return
    }
    const current = draft.draft
    const input = {
      attachmentIds: files.attachmentIds,
      ...(address.source === 'gmail' ? { retainedAttachmentFingerprints: files.staged
        .flatMap((file) => file.emailFileFingerprint ? [file.emailFileFingerprint] : []) } : {}),
      bcc: recipients(draft.draft.bcc), body: draft.draft.body, cc: recipients(draft.draft.cc),
      ...(typeof current.includeSignature === 'boolean' ? { includeSignature: current.includeSignature } : {}),
      // The provider-facing reply header is its RFC Message-ID, not the
      // mailbox-local UID/Gmail message id used by this reader's route.
      ...mailComposeReplyHeaders(replyTo, replyReference),
      subject: draft.draft.subject, to: recipients(draft.draft.to),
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
      // Gmail always creates the reviewed provider draft before its held send;
      // IMAP/SMTP intentionally keeps this local and uses the explicit send route.
      const gmailAction = address.source === 'gmail'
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
          // updates/reuses it instead of creating another Gmail draft.
          setComposeDraft({ ...current, gmailDraftId: gmailAction.id, requestId })
          await draft.flush()
        }
        setRecreateGmailDraft(false)
      }
      const result = gmailAction
        ? await send.mutateAsync({
          draftId: gmailAction.id,
          expectedFingerprint: gmailAction.contentFingerprint,
        })
        : await send.mutateAsync({
          ...validInput,
          folder: address.folder,
          idempotencyKey: requestId!,
        })
      const heldSend = gmailAction && result.status === 'sending' && result.sendAfter
        ? { draftId: gmailAction.id, sendAfter: result.sendAfter }
        : undefined
      if (heldSend) {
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
      setSent({ ...result, id: result.id || result.actionId || gmailAction?.id || '' })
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
    if (!draftId) return
    try {
      await undo.mutateAsync(draftId)
    } catch (cause) {
      setError(formErrorMessage(cause, t('compose.undoFailed')))
      return
    }
    if (heldGmailSend) {
      setComposeDraft((current) => ({ ...current, gmailHeldSend: undefined }))
      await draft.flush()
    }
    editedProviderDraftRef.current = false
    if (activeGmailDraftId) {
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
        cc: refreshed.data.cc.join(', '), subject: refreshed.data.subject,
        to: refreshed.data.to.join(', '),
      })
      setSent(null)
      return
    }
    // A freshly created draft is still using its local-draft key. Turn this
    // same composer into an existing-draft flow; the now-enabled query has a
    // new key and the hydration effect loads the restored provider content.
    hydratedDraftRef.current = null
    providerDraftRef.current = null
    setActiveGmailDraftId(draftId)
    setSent(null)
  }

  const sentConfirmation = deriveMailSendOutcome({
    gmailAction: gmailActionStatus.data, heldSend: heldGmailSend, mailboxAction: mailboxAction.data,
    mailboxActionId: draft.draft.mailboxSendActionId, mailboxNeedsCheck: draft.draft.mailboxSendNeedsCheck,
    sent, source: address.source,
  })
  const mailboxSendLocked = address.source === 'mailbox' && Boolean(draft.draft.mailboxSendNeedsCheck || (draft.draft.mailboxSendActionId && (
    mailboxAction.isPending || mailboxAction.isError || mailboxAction.data?.state !== 'ready'
  )))
  // A persisted action is ambiguous until the owner-only status endpoint says
  // it is editable again. A network failure/404 must not reopen Send.
  const gmailActionLocked = Boolean(gmailActionId && (
    gmailActionStatus.isPending || gmailActionStatus.isError || gmailActionStatus.data?.state !== 'draft'
  ))
  const composerLocked = !account.canSend || gmailActionLocked || mailboxSendLocked
    || send.isPending || createDraft.isPending || updateDraft.isPending

  if (sentConfirmation) return <GmailSendOutcomePanel
    onBackToMail={onSent}
    onStartNewEmail={startNewEmailAfterUnknownDelivery}
    onUndo={() => void undoGmailSend()}
    outcome={sentConfirmation satisfies GmailSendOutcome}
    undoPending={undo.isPending}
  />

  // A provider-owned Gmail draft is never an empty editable form. Its live
  // content must arrive first, and a late refetch may not replace words the
  // person has already started editing.
  if (existingProviderDraft && hydratedDraftRef.current !== activeGmailDraftId) {
    if (providerDraft.isError) return (
      <section className="px-[var(--page-gutter)] py-6">
        <p aria-live="polite" className="text-sm text-[color:var(--danger)]">{t('compose.gmailDraftLoadFailed')}</p>
        <button className="mt-3 admin-button admin-button-secondary" onClick={() => void providerDraft.refetch()} type="button">{t('compose.retry')}</button>
        {onOpenSettings ? <button className="ml-2 mt-3 admin-button admin-button-secondary" onClick={onOpenSettings} type="button">{t('mail.openSettings')}</button> : null}
      </section>
    )
    return <p className="px-[var(--page-gutter)] py-6 text-sm text-[color:var(--tx2)]">{t('compose.loadingGmailDraft')}</p>
  }
  if (unsupportedProviderDraft && providerDraft.data) return <GmailUnsupportedDraftPanel
    attachments={providerDraft.data.attachments} reason={providerDraft.data.unsupportedReason}
  />

  return (
    <form className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[var(--page-gutter)] py-4" noValidate
      onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <label className="grid gap-1 text-sm text-[color:var(--tx2)]">{t('compose.from')}
        <input aria-label={t('compose.from')} className="admin-input" disabled value={account.address} />
      </label>
      <MailField error={recipientErrors.to} label={t('compose.to')} onChange={(to) => updateRecipient('to', to)} required value={draft.draft.to} />
      <MailField error={recipientErrors.cc} label={t('compose.cc')} onChange={(cc) => updateRecipient('cc', cc)} value={draft.draft.cc} />
      <MailField error={recipientErrors.bcc} label={t('compose.bcc')} onChange={(bcc) => updateRecipient('bcc', bcc)} value={draft.draft.bcc} />
      <MailField label={t('compose.subject')} onChange={(subject) => updateComposeDraft((value) => ({ ...value, subject }))} value={draft.draft.subject} />
      <label className="grid gap-1 text-sm text-[color:var(--tx2)]">{t('compose.message')}
        <textarea aria-label={t('compose.message')} className="admin-input min-h-44 resize-y" onChange={(event) => updateComposeDraft((value) => ({ ...value, body: event.target.value }))} value={draft.draft.body} />
      </label>
      <MailComposeSignatureRow
        accountId={`${address.source === 'mailbox' ? 'mailbox' : 'comms'}:${address.accountId}`}
        onChange={(includeSignature) => updateComposeDraft((value) => ({ ...value, includeSignature }))}
        value={draft.draft.includeSignature ?? null}
      />
      {replyTo ? <p className="text-xs text-[color:var(--tx3)]">{t('compose.replyingTo', { sender: replyTo.from ?? t('compose.thisMessage') })}</p> : null}
      {gmailActionStatus.isError ? <p aria-live="polite" className="text-sm text-[color:var(--danger)]" data-testid="gmail-action-status-error">{t('compose.deliveryCheck')} <button className="font-semibold text-[color:var(--accent)]" onClick={() => void refetchGmailAction()} type="button">{t('compose.retry')}</button></p> : null}
      {mailboxAction.data?.state === 'delivery_unknown' ? <p aria-live="polite" className="text-sm text-[color:var(--danger)]" data-testid="mailbox-delivery-unknown">{t('compose.deliveryUnknown')}</p> : null}
      {error ? <p aria-live="polite" className="text-sm text-[color:var(--danger)]">{error}</p> : null}
      {recreateGmailDraft ? <button className="admin-button admin-button-secondary" onClick={startNewGmailDraft} type="button">{t('compose.newGmailDraft')}</button> : null}
      {!account.canSend ? <p className="text-sm text-[color:var(--tx2)]">{t('compose.cannotSend')} {onOpenSettings ? <button className="font-semibold text-[color:var(--accent)]" onClick={onOpenSettings} type="button">{t('mail.openSettings')}</button> : t('compose.checkSettings')}</p> : null}
      <ComposerAttachments attachments={files} disabled={composerLocked} />
      <div className="flex items-center gap-3">
        <ComposerAttachButton disabled={composerLocked} files={files} testId="mail-compose-file-input" />
        <button className="admin-button admin-button-primary" disabled={composerLocked
          || files.isUploading || files.staged.some((file) => file.status === 'error')} type="submit">
          {send.isPending ? t('compose.sending') : t('compose.send')}
        </button>
      </div>
    </form>
  )
}
const MailField = ({ error, label, onChange, required = false, value }: {
  error?: string
  label: string
  onChange: (value: string) => void
  required?: boolean
  value: string
}) => (
  <FormField error={error} label={label} required={required}>
    <Input aria-label={label} onChange={(event) => onChange(event.target.value)} value={value} />
  </FormField>
)
