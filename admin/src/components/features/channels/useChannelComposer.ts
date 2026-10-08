import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CHAT_MESSAGE_MAX_CHARS,
  RunCreditBudgetIntentSchema,
  detectSecrets,
  type RunCreditBudgetIntent,
} from '@nessie/schemas'
import type { AgentMention, MentionInputHandle } from '../../shared/MentionInput'
import {
  useSendMessage,
  useUploadAttachment,
  type SendMessageThreadExtras,
} from '../../../facades/messages/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import type { ChannelRecord, ThreadMessageRecord } from '../../../lib/api-client'
import type { OptimisticMessage } from './channel-feed'
import { useDraft } from '../../../navigation/useDraft'
import {
  composerAttachmentIdsMatch,
  composerDraftIsEmpty,
  emptyComposerDraft,
  isDefinitiveSendRefusal,
  isSendAccessRefusal,
  reviveComposerDraft,
  settleComposerSendAttempt,
  storableComposerAttachments,
  type ComposerDraft,
} from './composer-draft'
import {
  useComposerAttachments,
  type StagedAttachment,
} from './useComposerAttachments'
import type { SecretRecord } from '../../../facades/secrets/hooks'
import { useMentionInviteGate } from './useMentionInviteGate'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  secretCaptureProjectId,
  useSecretCapture,
} from './useSecretCapture'
import { useChannelComposerInvites } from './useChannelComposerInvites'

interface UseChannelComposerParams {
  activeChannel: ChannelRecord | null
  /** The visible thread; channels have many threads, so never infer General. */
  activeThreadId: string | undefined
  threadMessages: ThreadMessageRecord[]
  currentUserId: string | undefined
  // Reply-routing extras are read at send time so the checkbox stays live.
  getSendExtras?: () => SendMessageThreadExtras
  // Entity-scoped draft key; null while the owning channel/thread is unknown.
  draftKey: string | null
}

const newClientMessageId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`

export const useChannelComposer = ({
  activeChannel,
  activeThreadId,
  threadMessages,
  currentUserId,
  draftKey,
  getSendExtras,
}: UseChannelComposerParams) => {
  const { t } = useTranslation('channels')
  const sendMessage = useSendMessage(activeThreadId)
  const billingCapability = useUoaBillingCapability()
  const canSetCreditCap = Boolean(billingCapability.data?.scope?.userId)
  const [creditCapInput, setCreditCapInput] = useState('')
  useEffect(() => { setCreditCapInput('') }, [draftKey,
    billingCapability.data?.scope?.organisationId,
    billingCapability.data?.scope?.teamId,
    billingCapability.data?.scope?.userId,
    billingCapability.data?.scope?.tokenVersion])
  const uploadAttachment = useUploadAttachment()
  const attachments = useComposerAttachments()
  // Drafts (docs/navigation/overview.md → "Drafts"): text and staged-attachment
  // metadata persist per entity, so switching channels can no longer carry one
  // conversation's unsent post into the next.
  const draft = useDraft<ComposerDraft>(draftKey, {
    initial: emptyComposerDraft,
    isEmpty: composerDraftIsEmpty,
    revive: reviveComposerDraft,
  })
  const message = draft.draft.text
  const setDraft = draft.setDraft
  const clearDraft = draft.clear
  const [optimisticMessages, setOptimisticMessages] = useState<OptimisticMessage[]>([])
  const [oversizePaste, setOversizePaste] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const [requiresConfirmation, setRequiresConfirmation] = useState(false)
  const [isSendingAsFile, setIsSendingAsFile] = useState(false)
  const viewerIsOrganizationAdmin = useIsOrganizationAdmin()
  const invites = useChannelComposerInvites(activeChannel?.id, activeThreadId)
  const { setPendingAgentInvites, setPendingInviteMessageIds } = invites
  const {
    capture: secretCapture,
    dismiss: dismissSecretCapture,
    intercept: interceptSecret,
    release: releaseSecret,
  } = useSecretCapture({ projectId: secretCaptureProjectId(activeChannel, { viewerIsOrganizationAdmin }) })
  const mentionRef = useRef<MentionInputHandle>(null)
  const sendAttemptLockedRef = useRef(Boolean(draft.draft.sendAttempt) || sendMessage.isPending)
  sendAttemptLockedRef.current = Boolean(draft.draft.sendAttempt) || sendMessage.isPending
  const setCreditCap = useCallback<React.Dispatch<React.SetStateAction<string>>>((value) => {
    if (sendAttemptLockedRef.current) return
    setCreditCapInput(value)
  }, [])
  const creditCap = draft.draft.sendAttempt?.creditBudgetIntent?.limitCredits ?? creditCapInput
  const sendInFlightRef = useRef(false)
  const activeDraftContextRef = useRef({ draftKey, generation: 0 })
  const [deliveringAttempt, setDeliveringAttempt] = useState<{
    context: typeof activeDraftContextRef.current
    clientMessageId: string
  } | null>(null)
  const activeAttemptIdRef = useRef(draft.draft.sendAttempt?.clientMessageId ?? null)
  if (activeDraftContextRef.current.draftKey !== draftKey) {
    activeDraftContextRef.current = {
      draftKey,
      generation: activeDraftContextRef.current.generation + 1,
    }
    activeAttemptIdRef.current = null
  }

  const setMessage = useCallback<React.Dispatch<React.SetStateAction<string>>>(
    (value) => {
      if (sendAttemptLockedRef.current) {
        mentionRef.current?.setText(draft.draft.text)
        return
      }
      setDraft((current) => ({
        ...current,
        text: typeof value === 'function' ? value(current.text) : value,
      }))
    },
    [draft.draft.text, setDraft],
  )

  // The composer's editor is uncontrolled, so it is repainted only when the
  // draft was replaced by the hook itself (a channel switch, a restore, a
  // send) — `revision`, never the text, which typing changes on every key.
  const { revision: draftRevision } = draft
  const draftValue = draft.draft
  const restoreStaged = attachments.restoreStaged
  const restoringDraftAttachmentsRef = useRef(false)
  useEffect(() => {
    activeAttemptIdRef.current = draftValue.sendAttempt?.clientMessageId ?? null
    restoringDraftAttachmentsRef.current = true
    mentionRef.current?.setText(draftValue.text)
    restoreStaged(draftValue.attachments)
    // Reacting to the draft's own replacements only; `draftValue` is read at
    // that render and must not re-trigger this on a keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftRevision])

  // Finished uploads flow the other way, so a reload re-stages the same files.
  const stagedAttachments = attachments.staged
  useEffect(() => {
    const storable = storableComposerAttachments(stagedAttachments)
    if (restoringDraftAttachmentsRef.current) {
      if (!composerAttachmentIdsMatch(draftValue.attachments, storable)) return
      restoringDraftAttachmentsRef.current = false
    }
    // Hydration may already have replaced the ref behind this render.
    setDraft((current) =>
      current.sendAttempt || !composerAttachmentIdsMatch(current.attachments, draftValue.attachments)
      || composerAttachmentIdsMatch(current.attachments, storable)
        ? current
        : { ...current, attachments: storable })
  }, [draftRevision, draftValue.attachments, setDraft, stagedAttachments])

  // Remove optimistic bubbles once matching persisted messages arrive.
  useEffect(() => {
    if (optimisticMessages.length === 0) return
    const persistedContents = new Set(
      threadMessages
        .filter((m) => m.role === 'user' && m.userId === currentUserId)
        .map((m) => m.content),
    )
    if ([...optimisticMessages].some((o) => persistedContents.has(o.content))) {
      setOptimisticMessages((current) =>
        current.filter((o) => !persistedContents.has(o.content) || o.status === 'failed'),
      )
    }
  }, [threadMessages, optimisticMessages, currentUserId])

  // Reset optimistic state when switching channels.
  useEffect(() => {
    setOptimisticMessages([])
    setSendError(null)
    setRequiresConfirmation(false)
    dismissSecretCapture()
  }, [activeChannel?.id, activeThreadId, dismissSecretCapture])

  const deliverText = useCallback(
    async (
      rawText: string,
      agentMentions: AgentMention[] = [],
      extraAttachments: StagedAttachment[] = [],
      options: { ownsSendLock?: boolean; preserveDraftText?: boolean; explicitGoalIntent?: true } = {},
    ) => {
      if (sendInFlightRef.current && !options.ownsSendLock) return
      const text = rawText.trim()
      const currentDraft = draft.draft
      const isRetry = Boolean(currentDraft.sendAttempt)
      if (currentDraft.sendAttempt?.creditBudgetIntentInvalid) {
        setSendError(t('composer.creditCapInvalid'))
        return
      }
      const attemptText = isRetry
        ? currentDraft.sendAttempt?.content ?? currentDraft.text.trim()
        : text
      const attachmentIds = isRetry
        ? currentDraft.attachments.flatMap((entry) => entry.attachmentId ? [entry.attachmentId] : [])
        : [...attachments.attachmentIds, ...extraAttachments.flatMap((entry) =>
          entry.attachmentId ? [entry.attachmentId] : [])]
      // A post needs text or at least one uploaded file (attachment-only send).
      if (!activeChannel || (!attemptText && attachmentIds.length === 0)) {
        return
      }

      let creditBudgetIntent: RunCreditBudgetIntent | undefined
      if (!isRetry && creditCap) {
        if (!canSetCreditCap) {
          setSendError(t('composer.creditCapSendRenewal'))
          return
        }
        const parsed = RunCreditBudgetIntentSchema.safeParse({ limitCredits: creditCap })
        if (!parsed.success) {
          setSendError(t('composer.creditCapInvalid'))
          return
        }
        creditBudgetIntent = parsed.data
      }

      if (!isRetry && text.length > CHAT_MESSAGE_MAX_CHARS) {
        // Typed-past-the-limit path: show the same dialog so the user can
        // trim or cancel instead of getting a server 413 after the round
        // trip.
        setOversizePaste(text)
        return
      }

      if (interceptSecret(attemptText, { agentMentions, replacementMode: 'message' })) {
        // Cancel the debounced local write and synchronously remove any draft
        // written while the credential was still incomplete.
        clearDraft()
        mentionRef.current?.clear()
        return
      }

      if (sendMessage.isPending) return
      if (!options.ownsSendLock) sendInFlightRef.current = true
      const attemptAttachmentIds = attachmentIds
      const sendAttempt = currentDraft.sendAttempt ?? {
        agentMentions,
        clientMessageId: newClientMessageId(),
        content: attemptText,
        extras: getSendExtras?.() ?? {},
        ...(creditBudgetIntent ? { creditBudgetIntent } : {}),
        ...(options.explicitGoalIntent ? { explicitGoalIntent: true as const } : {}),
        ...(requiresConfirmation && activeChannel.adminOnlyPosting && !getSendExtras
          ? { requiresConfirmation: true as const } : {}),
      }
      const attemptDraftKey = draftKey
      const attemptDraftContext = activeDraftContextRef.current
      activeAttemptIdRef.current = sendAttempt.clientMessageId
      sendAttemptLockedRef.current = true
      setDeliveringAttempt({ context: attemptDraftContext, clientMessageId: sendAttempt.clientMessageId })
      const isCurrentAttempt = () =>
        activeDraftContextRef.current === attemptDraftContext
        && activeDraftContextRef.current.draftKey === attemptDraftKey
        && activeAttemptIdRef.current === sendAttempt.clientMessageId
      try {
        if (!isRetry) {
          setDraft((current) => ({
            ...current,
            attachments: storableComposerAttachments([...attachments.staged, ...extraAttachments]),
            ...(!options.preserveDraftText ? { text: rawText } : {}),
            sendAttempt,
          }))
          // The key, exact submitted text and finished upload ids must survive
          // a reload even when the request outcome is not known to the browser.
          await draft.flush()
        }
        // Attachment-only posts appear on the refetch instead of an optimistic bubble.
        if (attemptText) {
          const optimistic: OptimisticMessage = {
            clientId: sendAttempt.clientMessageId,
            content: attemptText,
            createdAt: new Date().toISOString(),
            status: 'sending',
          }
          setOptimisticMessages((current) => {
            const existing = current.some((entry) => entry.clientId === optimistic.clientId)
            return existing
              ? current.map((entry) => entry.clientId === optimistic.clientId
                ? { ...entry, status: 'sending' } : entry)
              : [...current, optimistic]
          })
        }
        setSendError(null)
        const result = await sendMessage.mutateAsync({
          clientMessageId: sendAttempt.clientMessageId,
          content: attemptText,
          ...(sendAttempt.creditBudgetIntent ? { creditBudgetIntent: sendAttempt.creditBudgetIntent } : {}),
          ...(sendAttempt.explicitGoalIntent ? { explicitGoalIntent: true } : {}),
          ...(sendAttempt.agentMentions.length > 0 ? { agentMentions: sendAttempt.agentMentions } : {}),
          ...(attemptAttachmentIds.length > 0 ? { attachmentIds: attemptAttachmentIds } : {}),
          ...sendAttempt.extras,
          ...(sendAttempt.requiresConfirmation ? { requiresConfirmation: true } : {}),
        })
        if (!isCurrentAttempt()) return
        // Staged files are dropped only once they are safely linked, so a
        // failed send keeps them for a retry. The draft goes with them: a sent
        // message is no longer unsent.
        attachments.clearStaged()
        clearDraft()
        setCreditCapInput('')
        activeAttemptIdRef.current = null
        sendAttemptLockedRef.current = false
        setOptimisticMessages((current) =>
          current.filter((entry) => entry.clientId !== sendAttempt.clientMessageId),
        )
        setRequiresConfirmation(false)
        // Surface @mentioned agents that aren't members of this channel so the
        // user can invite them; they were not dispatched.
        if (result.pendingAgentInvites.length > 0) {
          setPendingAgentInvites((current) => {
            const seen = new Set(current.map((a) => a.id))
            return [...current, ...result.pendingAgentInvites.filter((a) => !seen.has(a.id))]
          })
          setPendingInviteMessageIds((current) => {
            const next = { ...current }
            for (const agent of result.pendingAgentInvites) {
              next[agent.id] ??= result.message.id
            }
            return next
          })
        }
      } catch (error) {
        if (!isCurrentAttempt()) return
        const definitiveRefusal = isDefinitiveSendRefusal(error) && !isRetry
        if (definitiveRefusal) {
          setOptimisticMessages((current) =>
            current.filter((entry) => entry.clientId !== sendAttempt.clientMessageId),
          )
        } else {
          setOptimisticMessages((current) =>
            current.map((entry) =>
              entry.clientId === sendAttempt.clientMessageId ? { ...entry, status: 'failed' } : entry,
            ),
          )
        }
        setDraft((current) =>
          settleComposerSendAttempt(current, sendAttempt.clientMessageId, error, isRetry),
        )
        if (definitiveRefusal) {
          activeAttemptIdRef.current = null
          sendAttemptLockedRef.current = false
        }
        setSendError(definitiveRefusal || isSendAccessRefusal(error)
          ? formErrorMessage(error, t('child.sendError')) : null)
      } finally {
        setDeliveringAttempt((current) => current?.context === attemptDraftContext
          && current.clientMessageId === sendAttempt.clientMessageId ? null : current)
        if (!options.ownsSendLock) sendInFlightRef.current = false
      }
    },
    [activeChannel, attachments, clearDraft, draft, draftKey, interceptSecret, sendMessage,
      getSendExtras, setDraft, requiresConfirmation, setPendingAgentInvites,
      setPendingInviteMessageIds, creditCap, canSetCreditCap, t],
  )

  // A held draft goes back into the editor, so Cancel leaves it where it was.
  const restoreDraft = useCallback((text: string) => {
    setMessage(text)
    mentionRef.current?.setText(text)
  }, [setMessage])
  const mentionGate = useMentionInviteGate({
    activeChannel,
    currentUserId,
    deliver: deliverText,
    restoreDraft,
  })
  const { clearToSend } = mentionGate

  // Asks before a post that @mentions somebody who cannot read the channel.
  // A draft the delivery path would refuse anyway (too long, carrying a
  // secret, empty) goes straight there, so its own dialog comes first.
  const sendText = useCallback(
    async (rawText: string, agentMentions: AgentMention[] = [],
      options: { explicitGoalIntent?: true } = {}) => {
      if (draft.draft.sendAttempt) {
        await deliverText(draft.draft.text, draft.draft.sendAttempt.agentMentions)
        return
      }
      const text = rawText.trim()
      if (text && text.length <= CHAT_MESSAGE_MAX_CHARS && !detectSecrets(text)[0]) {
        try {
          if (!(await clearToSend(text, agentMentions))) return
        } catch (error) {
          setSendError(formErrorMessage(error, t('child.sendError')))
          return
        }
      }
      await deliverText(rawText, agentMentions, [], options)
    },
    [clearToSend, deliverText, draft.draft, t],
  )

  const insertEmoji = useCallback((emoji: string) => {
    mentionRef.current?.insertText(emoji)
    mentionRef.current?.focus()
  }, [])

  const sendMessageSubmit = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    const text = mentionRef.current?.getText() ?? message
    const agentMentions = mentionRef.current?.getAgentMentions() ?? []
    await sendText(text, agentMentions)
  }

  // Oversize escape hatch: upload the whole paste as a .txt attachment and
  // post it as a message referencing the uploaded file.
  const sendAsFile = useCallback(
    async (rawText: string) => {
      if (
        !activeChannel
        || sendInFlightRef.current
        || draft.draft.sendAttempt
        || sendMessage.isPending
      ) {
        return
      }
      if (interceptSecret(rawText, { agentMentions: [], replacementMode: 'file' })) {
        setOversizePaste(null)
        return
      }
      setSendError(null)
      sendInFlightRef.current = true
      setIsSendingAsFile(true)
      try {
        const file = new File([rawText], 'pasted-text.txt', { type: 'text/plain' })
        const attachment = await uploadAttachment.mutateAsync(file)
        setOversizePaste(null)
        await deliverText(`Shared file: ${attachment.filename}`, [], [{
          attachmentId: attachment.id,
          clientId: newClientMessageId(),
          filename: attachment.filename,
          pct: 100,
          sizeBytes: file.size,
          status: 'done',
        }], { ownsSendLock: true, preserveDraftText: true })
      } catch (error) {
        setSendError(formErrorMessage(error, t('child.sendError')))
      } finally {
        setIsSendingAsFile(false)
        sendInFlightRef.current = false
      }
    },
    [activeChannel, draft.draft, deliverText, interceptSecret, uploadAttachment, sendMessage, t],
  )

  const confirmSecretCapture = useCallback(
    async (secret: SecretRecord) => {
      const turn = releaseSecret(secret)
      if (!turn) return
      if (turn.replacementMode === 'file') {
        await sendAsFile(turn.content)
        return
      }
      await sendText(turn.content, turn.agentMentions)
    },
    [releaseSecret, sendAsFile, sendText],
  )

  const isDeliveringCurrentAttempt = deliveringAttempt !== null
    && deliveringAttempt.context === activeDraftContextRef.current
    && deliveringAttempt.clientMessageId === draft.draft.sendAttempt?.clientMessageId

  return {
    message,
    creditCap,
    canSetCreditCap,
    setCreditCap,
    requiresConfirmation,
    setRequiresConfirmation,
    setMessage,
    optimisticMessages,
    oversizePaste,
    setOversizePaste,
    mentionRef,
    isSendPending: sendMessage.isPending || isSendingAsFile || isDeliveringCurrentAttempt,
    hasUnresolvedAttempt: Boolean(draft.draft.sendAttempt) && !isDeliveringCurrentAttempt,
    sendError,
    attachments,
    insertEmoji,
    sendText,
    sendMessageSubmit,
    sendAsFile,
    pendingAgentInvites: invites.pendingAgentInvites,
    invitingAgentId: invites.invitingAgentId,
    inviteErrors: invites.inviteErrors,
    invitePendingAgent: invites.invitePendingAgent,
    dismissPendingAgent: invites.dismissPendingAgent,
    secretCapture,
    confirmSecretCapture,
    dismissSecretCapture,
    mentionInvite: mentionGate.controller,
  }
}
