import { nativeBrowserContext } from '../../../lib/native-kelpie'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_MAX_CHARS, detectSecrets } from '@nessie/schemas'
import type { AgentMention, MentionInputHandle } from '../../shared/MentionInput'
import { useSendMessage, type SendMessageThreadExtras } from '../../../facades/messages/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import type { ChannelRecord, ThreadMessageRecord } from '../../../lib/api-client'
import type { OptimisticMessage } from './channel-feed'
import { useDraft } from '../../../hooks/useDraft'
import { MessageNotSentError, type ComposerDelivery } from './composer-delivery'
import {
  addressedMentions,
  agentPanelContent,
  composerDraftIsEmpty,
  emptyComposerDraft,
  isDefinitiveSendRefusal,
  isSendAccessRefusal,
  replyBroadcastChecked,
  reviveComposerDraft,
  settleComposerSendAttempt,
  storableComposerAttachments,
  type ComposerDraft,
} from './composer-draft'
import { useComposerAttachments, type StagedAttachment } from './useComposerAttachments'
import type { SecretRecord } from '../../../facades/secrets/hooks'
import type { MentionDelivery } from './mention-invite'
import { MentionAudienceError, useMentionInviteGate, type MentionInviteController } from './useMentionInviteGate'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { secretCaptureProjectId, useSecretCapture } from './useSecretCapture'
import { useChannelComposerInvites } from './useChannelComposerInvites'
import { useComposerDirectCopies } from './useComposerDirectCopies'
import { useComposerDraftSync } from './useComposerDraftSync'
import { draftText } from './composer-mention-draft'
import { useComposerOptimisticMessages } from './useComposerOptimisticMessages'
import { useComposerOversizeSend } from './useComposerOversizeSend'
import { useComposerSendReconciliation } from './useComposerSendReconciliation'
import { useComposerTextLimit } from './useComposerTextLimit'

interface UseChannelComposerParams {
  addressedAgent?: { id: AgentMention['agentId']; name: string }
  activeChannel: ChannelRecord | null
  /** The visible thread; channels have many threads, so never infer General. */
  activeThreadId: string | undefined
  currentUserId: string | undefined
  // Reply-routing extras are read at send time so the checkbox stays live.
  getSendExtras?: (alsoSendToChannel: boolean) => SendMessageThreadExtras
  // Entity-scoped draft key; null while the owning channel/thread is unknown.
  draftKey: string | null
  /** Server-loaded messages for this thread/reply thread, used to reconcile unconfirmed sends after reload. */
  loadedMessages?: readonly ThreadMessageRecord[]
  // Where the message goes instead of the thread: a run's own steer route, or
  // the conversation an agent home's first message opens. What it returns runs
  // once the sent draft is let go, which is when that home opens the conversation.
  deliver?: (attempt: ComposerDelivery) => Promise<(() => void) | void>
}

const newClientMessageId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`

export const useChannelComposer = ({
  addressedAgent,
  activeChannel,
  activeThreadId,
  currentUserId,
  deliver,
  draftKey,
  getSendExtras,
  loadedMessages,
}: UseChannelComposerParams) => {
  const { t } = useTranslation('channels')
  const subject = useAuthSession().me?.auth?.uoaSubject
  const sendMessage = useSendMessage(activeThreadId)
  const attachments = useComposerAttachments()
  const draft = useDraft<ComposerDraft>(draftKey, {
    initial: emptyComposerDraft,
    isEmpty: composerDraftIsEmpty,
    revive: reviveComposerDraft,
  })
  const message = draft.draft.text
  const { setDraft, clear: clearDraft } = draft
  const deliverDirectCopies = useComposerDirectCopies({ flushDraft: draft.flush, setDraft })
  const { optimisticMessages, setOptimisticMessages } = useComposerOptimisticMessages(
    activeChannel?.id, activeThreadId)
  const [sendError, setSendError] = useState<string | null>(null)
  const [requiresConfirmation, setRequiresConfirmation] = useState(false)
  const viewerIsOrganizationAdmin = useIsOrganizationAdmin()
  const invites = useChannelComposerInvites(activeChannel?.id, activeThreadId)
  const { recordPendingInvites } = invites
  const {
    capture: secretCapture,
    dismiss: dismissSecretCapture,
    intercept: interceptSecret,
    release: releaseSecret,
  } = useSecretCapture({ projectId: secretCaptureProjectId(activeChannel, { viewerIsOrganizationAdmin }) })
  const mentionRef = useRef<MentionInputHandle>(null)
  const sendAttemptLockedRef = useRef(Boolean(draft.draft.sendAttempt) || sendMessage.isPending)
  sendAttemptLockedRef.current = Boolean(draft.draft.sendAttempt) || sendMessage.isPending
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

  const setMessage = useCallback<React.Dispatch<React.SetStateAction<string>>>(value => {
    if (sendAttemptLockedRef.current) {
      mentionRef.current?.setText(draft.draft.text, draft.draft.mentionRanges)
      return
    }
    setDraft(current => ({
      ...current,
      ...draftText(typeof value === 'function' ? value(current.text) : value, mentionRef.current),
    }))
  }, [draft.draft.mentionRanges, draft.draft.text, setDraft])
  useComposerDraftSync({
    activeAttemptIdRef,
    draftRevision: draft.revision,
    draftValue: draft.draft,
    mentionRef,
    restoreStaged: attachments.restoreStaged,
    setDraft,
    stagedAttachments: attachments.staged,
  })
  const { oversize, oversizeDialog, setOversizePaste } = useComposerTextLimit(mentionRef, message, setMessage)

  useEffect(() => {
    setSendError(null)
    setOversizePaste(null)
    setRequiresConfirmation(false)
    dismissSecretCapture()
  }, [activeChannel?.id, activeThreadId, dismissSecretCapture, draftKey, setOversizePaste])

  const { readDraft, flush: flushDraft } = draft
  const finishAttempt = useCallback((clientMessageId: string) => {
    const current = readDraft()
    if (current.sendAttempt?.clientMessageId !== clientMessageId) return
    attachments.clearStaged()
    if (current.sendAttempt.preserveDraftText && current.text.trim()) {
      setDraft({ attachments: [], text: current.text, mentionRanges: current.mentionRanges })
      void flushDraft()
    } else clearDraft()
    activeAttemptIdRef.current = null
    sendAttemptLockedRef.current = false
    setOptimisticMessages((entries) => entries.filter((entry) => entry.clientId !== clientMessageId))
    setRequiresConfirmation(false)
    setSendError(null)
  }, [attachments, clearDraft, flushDraft, readDraft, setDraft, setOptimisticMessages])

  const deliverText = useCallback(
    async (
      rawText: string,
      agentMentions: AgentMention[] = [],
      extraAttachments: StagedAttachment[] = [],
      options: {
        ownsSendLock?: boolean
        preserveDraftText?: boolean
        explicitGoalIntent?: true
        audience?: MentionDelivery
      } = {},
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
        : agentPanelContent(text, addressedAgent?.name)
      const attachmentIds = isRetry
        ? currentDraft.attachments.flatMap((entry) => entry.attachmentId ? [entry.attachmentId] : [])
        : [...attachments.attachmentIds, ...extraAttachments.flatMap((entry) =>
          entry.attachmentId ? [entry.attachmentId] : [])]
      // A post needs text or at least one uploaded file (attachment-only send).
      if (!activeChannel || (!attemptText && attachmentIds.length === 0)) {
        return
      }

      if (!isRetry && text.length > CHAT_MESSAGE_MAX_CHARS) {
        // Typed-past-the-limit path: show the same dialog so the user can
        // trim or cancel instead of getting a server 413 after the round
        // trip.
        setOversizePaste(text, true)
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
      const extras: SendMessageThreadExtras = getSendExtras?.(replyBroadcastChecked(currentDraft)) ?? {}
      const sendExtras = extras.nativeBrowserClientId ? extras : { ...extras, ...nativeBrowserContext(subject) }
      const sendAttempt = currentDraft.sendAttempt ?? {
        agentMentions: addressedMentions(agentMentions, addressedAgent?.id),
        clientMessageId: newClientMessageId(),
        content: attemptText,
        ...(options.preserveDraftText && !oversize?.fromEditor ? { preserveDraftText: true as const } : {}),
        extras: { ...sendExtras,
          // A display label is never a human mention, even if a teammate has the same name.
          ...(attemptText !== text ? { channelMentionUserIds: [] } : {}),
          ...(options.audience ? { channelMentionUserIds: options.audience.channelMentionUserIds } : {}) },
        ...(options.audience?.directUserIds?.length ? { directCopies: options.audience.directUserIds.map(userId =>
          ({ userId, clientMessageId: newClientMessageId() })) } : {}),
        ...(options.explicitGoalIntent ? { explicitGoalIntent: true as const } : {}),
        ...(requiresConfirmation && activeChannel.adminOnlyPosting && !sendExtras.rootMessageId
          ? { requiresConfirmation: true as const } : {}),
        startedAt: new Date().toISOString(),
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
      let posted = false
      try {
        if (!isRetry) {
          setDraft((current) => ({
            ...current,
            attachments: storableComposerAttachments([...attachments.staged, ...extraAttachments]),
            ...(!options.preserveDraftText ? draftText(rawText, mentionRef.current) : {}),
            sendAttempt,
          }))
          // The key, exact submitted text and finished upload ids must survive
          // a reload even when the request outcome is not known to the browser.
          await draft.flush()
        }
        // Attachment-only posts appear on the refetch instead of an optimistic bubble.
        if (attemptText && !deliver && !sendAttempt.directCopies?.length) {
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
        const delivered = deliver ? await deliver({
          nativeBrowserClientId: sendAttempt.extras?.nativeBrowserClientId,
          nativeBrowserInstallationId: sendAttempt.extras?.nativeBrowserInstallationId,
          kelpieDeviceId: sendAttempt.extras?.kelpieDeviceId,
          agentMentions: sendAttempt.agentMentions,
          channelMentionUserIds: sendAttempt.extras.channelMentionUserIds,
          attachmentIds: attemptAttachmentIds,
          clientMessageId: sendAttempt.clientMessageId,
          content: attemptText,
          ...(sendAttempt.explicitGoalIntent ? { explicitGoalIntent: true as const } : {}),
          ...(sendAttempt.threadId ? { threadId: sendAttempt.threadId } : {}),
          rememberThread: async (threadId) => {
            setDraft((current) => current.sendAttempt?.clientMessageId === sendAttempt.clientMessageId
              ? { ...current, sendAttempt: { ...current.sendAttempt, threadId } } : current)
            await draft.flush()
          },
        }) : undefined
        const result = deliver ? null : await sendMessage.mutateAsync({
          clientMessageId: sendAttempt.clientMessageId,
          content: attemptText,
          ...(sendAttempt.creditBudgetIntent ? { creditBudgetIntent: sendAttempt.creditBudgetIntent } : {}),
          ...(sendAttempt.explicitGoalIntent ? { explicitGoalIntent: true } : {}),
          ...(sendAttempt.agentMentions.length > 0 ? { agentMentions: sendAttempt.agentMentions } : {}),
          ...(attemptAttachmentIds.length > 0 ? { attachmentIds: attemptAttachmentIds } : {}),
          ...sendAttempt.extras,
          ...(sendAttempt.requiresConfirmation ? { requiresConfirmation: true } : {}),
        })
        if (sendAttempt.directCopies?.length) {
          posted = true
          if (!isCurrentAttempt()) return
          setDraft(current => current.sendAttempt?.clientMessageId === sendAttempt.clientMessageId
            ? { ...current, sendAttempt: { ...current.sendAttempt, sourcePosted: true } } : current)
          await draft.flush()
          if (result?.message.content !== attemptText || result.message.deletedAt) {
            throw new Error('The source message changed before direct delivery')
          }
        }
        if (sendAttempt.directCopies?.length) {
          const copyResult = await deliverDirectCopies({
            attemptText,
            clientMessageId: sendAttempt.clientMessageId,
            directCopies: sendAttempt.directCopies,
            isCurrentAttempt,
          })
          if (!copyResult.ok) {
            if (copyResult.aborted) return
            throw copyResult.error
          }
        }
        if (!isCurrentAttempt()) return
        finishAttempt(sendAttempt.clientMessageId)
        // Surface @mentioned agents that aren't members of this channel so the
        // user can invite them; they were not dispatched.
        if (result && result.pendingAgentInvites.length > 0) {
          recordPendingInvites(result.pendingAgentInvites, result.message.id, activeChannel)
        }
        if (delivered) delivered()
      } catch (error) {
        if (!isCurrentAttempt()) return
        const definitiveRefusal = !posted && isDefinitiveSendRefusal(error) && !isRetry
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
          settleComposerSendAttempt(current, sendAttempt.clientMessageId, error, isRetry || posted),
        )
        if (definitiveRefusal) {
          activeAttemptIdRef.current = null
          sendAttemptLockedRef.current = false
        }
        setSendError(posted ? t('child.mentionInvite.directFailed') : error instanceof MessageNotSentError ? error.message
          : definitiveRefusal || isSendAccessRefusal(error)
            ? formErrorMessage(error, t('child.sendError')) : null)
      } finally {
        setDeliveringAttempt((current) => current?.context === attemptDraftContext
          && current.clientMessageId === sendAttempt.clientMessageId ? null : current)
        if (!options.ownsSendLock) sendInFlightRef.current = false
      }
    },
    [activeChannel, addressedAgent, attachments, clearDraft, deliver, deliverDirectCopies, draft, draftKey,
      interceptSecret, finishAttempt, oversize?.fromEditor, sendMessage, getSendExtras,
      subject, setDraft, requiresConfirmation,
      recordPendingInvites, setOptimisticMessages, setOversizePaste, t],
  )

  const mentionGate = useMentionInviteGate({
    activeChannel, currentUserId, draftKey, threadId: activeThreadId,
    announcement: Boolean(requiresConfirmation ||
      (activeChannel?.mandatoryAnnouncements && activeChannel.viewerCanConfigureAnnouncements)),
  })
  const { check } = mentionGate

  const sendText = useCallback(
    async (rawText: string, agentMentions: AgentMention[] = [],
      options: { explicitGoalIntent?: true } = {}) => {
      if (draft.draft.sendAttempt) {
        await deliverText(draft.draft.text, draft.draft.sendAttempt.agentMentions)
        return
      }
      const text = rawText.trim()
      if ((!deliver || activeChannel?.type === 'dm') && text
        && text.length <= CHAT_MESSAGE_MAX_CHARS && !detectSecrets(text)[0]) {
        try {
          const editor = mentionRef.current
          const editorText = editor?.getText()
          const sameText = editorText !== undefined && editorText.trim() === text
          return await check(sameText ? editorText : rawText, sameText ? editor!.getMentionRanges() : [],
            audience => deliverText(rawText, agentMentions, [], { ...options, audience }))
        } catch (error) {
          setSendError(error instanceof MentionAudienceError ? error.message
            : formErrorMessage(error, t('child.mentionInvite.checkError')))
          return
        }
      }
      await deliverText(rawText, agentMentions, [], options)
    },
    [activeChannel?.type, check, deliver, deliverText, draft.draft, t],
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

  const { isSendingAsFile, sendAsFile } = useComposerOversizeSend({
    activeChannel,
    activeThreadId,
    draftKey,
    oversize,
    deliverText,
    hasSendAttempt: Boolean(draft.draft.sendAttempt),
    interceptSecret,
    isSendPending: sendMessage.isPending,
    newClientMessageId,
    sendInFlightRef,
    setOversizePaste,
    setSendError,
  })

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

  const unresolvedAttempt = draft.draft.sendAttempt
  const isDeliveringCurrentAttempt = deliveringAttempt !== null
    && deliveringAttempt.context === activeDraftContextRef.current
    && deliveringAttempt.clientMessageId === unresolvedAttempt?.clientMessageId
  const reconciledInMessages = useComposerSendReconciliation({
    activeThreadId,
    attachmentCount: draft.draft.attachments.length,
    currentUserId,
    draftText: message,
    isDeliveringCurrentAttempt,
    isSendPending: sendMessage.isPending,
    loadedMessages,
    onConfirmed: finishAttempt,
    sendInFlightRef,
    unresolvedAttempt,
  })

  const mentionInvite: MentionInviteController = {
    ...mentionGate.controller,
    onStopRetryingDirect: unresolvedAttempt?.sourcePosted ? () => {
      const attempt = readDraft().sendAttempt
      if (sendInFlightRef.current || !attempt?.sourcePosted) return
      // The source already owns the files. End only the unacknowledged DM retries.
      finishAttempt(attempt.clientMessageId)
    } : undefined,
  }

  return {
    message,
    mentionRanges: draft.draft.mentionRanges,
    requiresConfirmation,
    setRequiresConfirmation,
    setMessage,
    optimisticMessages,
    oversizePaste: oversize?.text ?? null,
    oversizeDialog: { ...oversizeDialog, open: Boolean(activeChannel) && oversizeDialog.open },
    setOversizePaste,
    mentionRef,
    isSendPending: mentionGate.controller.pending || sendMessage.isPending
      || isSendingAsFile || isDeliveringCurrentAttempt,
    hasUnresolvedAttempt: Boolean(unresolvedAttempt) && !isDeliveringCurrentAttempt && !reconciledInMessages,
    sendError: sendError ?? (!isDeliveringCurrentAttempt && !reconciledInMessages && unresolvedAttempt?.sourcePosted
      ? t('child.mentionInvite.directFailed') : null),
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
    alsoSendToChannel: replyBroadcastChecked(draft.draft),
    setAlsoSendToChannel: (alsoSendToChannel: boolean) =>
      setDraft(current => current.sendAttempt ? current : { ...current, alsoSendToChannel }),
    secretCapture,
    confirmSecretCapture,
    dismissSecretCapture,
    mentionInvite,
  }
}
