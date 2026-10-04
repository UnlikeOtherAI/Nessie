import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_MAX_CHARS, detectSecrets } from '@nessie/schemas'
import type { AgentMention, MentionInputHandle } from '../../shared/MentionInput'
import {
  useSendMessage,
  useUploadAttachment,
  type PendingAgentInvite,
  type SendMessageThreadExtras,
} from '../../../facades/messages/hooks'
import { useBindAgent } from '../../../facades/agents/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import type { ChannelRecord, ThreadMessageRecord } from '../../../lib/api-client'
import type { OptimisticMessage } from './channel-feed'
import { useDraft } from '../../../navigation/useDraft'
import {
  composerAttachmentIdsMatch,
  composerDraftIsEmpty,
  emptyComposerDraft,
  isDefinitiveSendRefusal,
  reviveComposerDraft,
  settleComposerSendAttempt,
  storableComposerAttachments,
  type ComposerDraft,
} from './composer-draft'
import { useComposerAttachments, type ComposerAttachments } from './useComposerAttachments'
import type { SecretRecord } from '../../../facades/secrets/hooks'
import { useMentionInviteGate, type MentionInviteController } from './useMentionInviteGate'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  secretCaptureProjectId,
  useSecretCapture,
  type SecretCapture,
} from './useSecretCapture'

interface UseChannelComposerParams {
  activeChannel: ChannelRecord | null
  /**
   * The thread this composer posts into — the conversation on screen, which is
   * the room's General thread only when no other one is open. Explicit rather
   * than derived from the channel: a channel now holds many threads, and a
   * composer that resolved its own would post into General from inside a
   * conversation (docs/plans/2026-09-08-agent-conversations.md).
   */
  activeThreadId: string | undefined
  threadMessages: ThreadMessageRecord[]
  currentUserId: string | undefined
  // Optional per-send extras (reply-thread routing, #233) read at send time so
  // the "Also send to channel" checkbox can toggle without re-wiring the hook.
  getSendExtras?: () => SendMessageThreadExtras
  // `draft:composer:<channelId>` / `draft:reply:<rootMessageId>` — the entity
  // this composer belongs to. Null while it is not yet known; the composer then
  // keeps its state in memory only.
  draftKey: string | null
}

interface UseChannelComposerResult {
  message: string
  requiresConfirmation: boolean
  setRequiresConfirmation: React.Dispatch<React.SetStateAction<boolean>>
  setMessage: React.Dispatch<React.SetStateAction<string>>
  optimisticMessages: OptimisticMessage[]
  oversizePaste: string | null
  setOversizePaste: React.Dispatch<React.SetStateAction<string | null>>
  mentionRef: React.RefObject<MentionInputHandle | null>
  isSendPending: boolean
  hasUnresolvedAttempt: boolean
  sendError: string | null
  // Files staged for the next send (paperclip + drag-and-drop).
  attachments: ComposerAttachments
  insertEmoji: (emoji: string) => void
  sendText: (rawText: string, agentMentions?: AgentMention[]) => Promise<void>
  sendMessageSubmit: (event?: FormEvent<HTMLFormElement>) => Promise<void>
  sendAsFile: (rawText: string) => Promise<void>
  pendingAgentInvites: PendingAgentInvite[]
  invitingAgentId: string | null
  inviteErrors: Record<string, string>
  invitePendingAgent: (agentId: string) => Promise<void>
  dismissPendingAgent: (agentId: string) => void
  secretCapture: SecretCapture | null
  confirmSecretCapture: (secret: SecretRecord) => Promise<void>
  dismissSecretCapture: () => void
  // The invite-before-send question for people who cannot read this channel.
  mentionInvite: MentionInviteController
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
}: UseChannelComposerParams): UseChannelComposerResult => {
  const { t } = useTranslation('channels')
  const sendMessage = useSendMessage(activeThreadId)
  const uploadAttachment = useUploadAttachment()
  const attachments = useComposerAttachments()
  const bindAgent = useBindAgent()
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
  const [pendingAgentInvites, setPendingAgentInvites] = useState<PendingAgentInvite[]>([])
  const [pendingInviteMessageIds, setPendingInviteMessageIds] = useState<Record<string, string>>({})
  const [invitingAgentId, setInvitingAgentId] = useState<string | null>(null)
  const [inviteErrors, setInviteErrors] = useState<Record<string, string>>({})
  const [sendError, setSendError] = useState<string | null>(null)
  const [requiresConfirmation, setRequiresConfirmation] = useState(false)
  const viewerIsOrganizationAdmin = useIsOrganizationAdmin()
  const {
    capture: secretCapture,
    dismiss: dismissSecretCapture,
    intercept: interceptSecret,
    release: releaseSecret,
  } = useSecretCapture({ projectId: secretCaptureProjectId(activeChannel, { viewerIsOrganizationAdmin }) })
  const mentionRef = useRef<MentionInputHandle>(null)
  const sendAttemptLockedRef = useRef(Boolean(draft.draft.sendAttempt) || sendMessage.isPending)
  sendAttemptLockedRef.current = Boolean(draft.draft.sendAttempt) || sendMessage.isPending
  const activeDraftKeyRef = useRef(draftKey)
  activeDraftKeyRef.current = draftKey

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
  useEffect(() => {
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
    setDraft((current) =>
      composerAttachmentIdsMatch(current.attachments, storable)
        ? current
        : { ...current, attachments: storable })
  }, [setDraft, stagedAttachments])

  // Clear optimistic bubble once the real message from the server arrives.
  // Match on content + proximity: any optimistic entry whose content equals
  // a persisted user message can be dropped.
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

  // Reset optimistic + pending-invite state when switching channels.
  useEffect(() => {
    setOptimisticMessages([])
    setPendingAgentInvites([])
    setPendingInviteMessageIds({})
    setInviteErrors({})
    setSendError(null)
    setRequiresConfirmation(false)
    dismissSecretCapture()
  }, [activeChannel?.id, activeThreadId, dismissSecretCapture])

  const deliverText = useCallback(
    async (rawText: string, agentMentions: AgentMention[] = []) => {
      const text = rawText.trim()
      const currentDraft = draft.draft
      const isRetry = Boolean(currentDraft.sendAttempt)
      const attachmentIds = isRetry
        ? currentDraft.attachments.flatMap((entry) => entry.attachmentId ? [entry.attachmentId] : [])
        : attachments.attachmentIds
      // A post needs text or at least one uploaded file (attachment-only send).
      if (!activeChannel || (!text && attachmentIds.length === 0)) {
        return
      }

      if (text.length > CHAT_MESSAGE_MAX_CHARS) {
        // Typed-past-the-limit path: show the same dialog so the user can
        // trim or cancel instead of getting a server 413 after the round
        // trip.
        setOversizePaste(text)
        return
      }

      if (interceptSecret(text, { agentMentions, replacementMode: 'message' })) {
        // Cancel the debounced local write and synchronously remove any draft
        // written while the credential was still incomplete.
        clearDraft()
        mentionRef.current?.clear()
        return
      }

      if (sendMessage.isPending) return
      const attemptText = isRetry ? currentDraft.text.trim() : text
      const attemptAttachmentIds = attachmentIds
      const sendAttempt = currentDraft.sendAttempt ?? {
        agentMentions,
        clientMessageId: newClientMessageId(),
        extras: getSendExtras?.() ?? {},
        ...(requiresConfirmation && activeChannel.adminOnlyPosting && !getSendExtras
          ? { requiresConfirmation: true as const } : {}),
      }
      const attemptDraftKey = draftKey
      if (!isRetry) {
        sendAttemptLockedRef.current = true
        setDraft((current) => ({
          ...current,
          attachments: storableComposerAttachments(attachments.staged),
          sendAttempt,
        }))
        // The attempt key, message text and finished upload ids must survive a
        // reload even when the request outcome is not known to the browser.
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

      try {
        const result = await sendMessage.mutateAsync({
          clientMessageId: sendAttempt.clientMessageId,
          content: attemptText,
          ...(sendAttempt.agentMentions.length > 0 ? { agentMentions: sendAttempt.agentMentions } : {}),
          ...(attemptAttachmentIds.length > 0 ? { attachmentIds: attemptAttachmentIds } : {}),
          ...sendAttempt.extras,
          ...(sendAttempt.requiresConfirmation ? { requiresConfirmation: true } : {}),
        })
        if (activeDraftKeyRef.current !== attemptDraftKey) return
        // Staged files are dropped only once they are safely linked, so a
        // failed send keeps them for a retry. The draft goes with them: a sent
        // message is no longer unsent.
        attachments.clearStaged()
        clearDraft()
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
        if (activeDraftKeyRef.current !== attemptDraftKey) return
        setOptimisticMessages((current) =>
          current.map((entry) =>
            entry.clientId === sendAttempt.clientMessageId ? { ...entry, status: 'failed' } : entry,
          ),
        )
        setDraft((current) =>
          settleComposerSendAttempt(current, sendAttempt.clientMessageId, error),
        )
        if (isDefinitiveSendRefusal(error)) sendAttemptLockedRef.current = false
        setSendError(formErrorMessage(error, t('child.sendError')))
      }
    },
    [activeChannel, attachments, clearDraft, draft, draftKey, interceptSecret, sendMessage,
      getSendExtras, setDraft, requiresConfirmation, t],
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
    async (rawText: string, agentMentions: AgentMention[] = []) => {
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
      await deliverText(rawText, agentMentions)
    },
    [clearToSend, deliverText, draft.draft, t],
  )

  const insertEmoji = useCallback((emoji: string) => {
    mentionRef.current?.insertText(emoji)
    mentionRef.current?.focus()
  }, [])

  const clearInviteError = (agentId: string) =>
    setInviteErrors((current) => {
      if (!(agentId in current)) {
        return current
      }
      const next = { ...current }
      delete next[agentId]
      return next
    })

  const dismissPendingAgent = useCallback((agentId: string) => {
    setPendingAgentInvites((current) => current.filter((a) => a.id !== agentId))
    setPendingInviteMessageIds((current) => {
      const next = { ...current }
      delete next[agentId]
      return next
    })
    clearInviteError(agentId)
  }, [])

  const invitePendingAgent = useCallback(
    async (agentId: string) => {
      if (!activeChannel) {
        return
      }
      setInvitingAgentId(agentId)
      clearInviteError(agentId)
      try {
        const triggerMessageId = pendingInviteMessageIds[agentId]
        await bindAgent.mutateAsync({
          agentId,
          channelId: activeChannel.id,
          ...(triggerMessageId ? { triggerMessageId } : {}),
        })
        setPendingAgentInvites((current) => current.filter((a) => a.id !== agentId))
        setPendingInviteMessageIds((current) => {
          const next = { ...current }
          delete next[agentId]
          return next
        })
      } catch (error) {
        setInviteErrors((current) => ({
          ...current,
          [agentId]:
            formErrorMessage(error, t('child.inviteAgentError')),
        }))
      } finally {
        setInvitingAgentId(null)
      }
    },
    [activeChannel, bindAgent, pendingInviteMessageIds, t],
  )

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
      if (!activeChannel) {
        return
      }
      if (interceptSecret(rawText, { agentMentions: [], replacementMode: 'file' })) {
        setOversizePaste(null)
        return
      }
      setSendError(null)
      try {
        const file = new File([rawText], 'pasted-text.txt', { type: 'text/plain' })
        const attachment = await uploadAttachment.mutateAsync(file)
        await sendMessage.mutateAsync({
          attachmentIds: [attachment.id],
          content: `Shared file: ${attachment.filename}`,
          ...(requiresConfirmation && activeChannel.adminOnlyPosting && !getSendExtras
            ? { requiresConfirmation: true } : {}),
          // Same routing as a typed reply — without this the escape hatch posted
          // to the channel instead of into the open reply thread.
          ...getSendExtras?.(),
        })
        clearDraft()
        setRequiresConfirmation(false)
        setOversizePaste(null)
      } catch (error) {
        setSendError(formErrorMessage(error, t('child.sendError')))
      }
    },
    [activeChannel, clearDraft, interceptSecret, uploadAttachment, sendMessage, getSendExtras, requiresConfirmation, t],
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

  return {
    message,
    requiresConfirmation,
    setRequiresConfirmation,
    setMessage,
    optimisticMessages,
    oversizePaste,
    setOversizePaste,
    mentionRef,
    isSendPending: sendMessage.isPending,
    hasUnresolvedAttempt: Boolean(draft.draft.sendAttempt),
    sendError,
    attachments,
    insertEmoji,
    sendText,
    sendMessageSubmit,
    sendAsFile,
    pendingAgentInvites,
    invitingAgentId,
    inviteErrors,
    invitePendingAgent,
    dismissPendingAgent,
    secretCapture,
    confirmSecretCapture,
    dismissSecretCapture,
    mentionInvite: mentionGate.controller,
  }
}
