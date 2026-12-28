import { useOpenRoute } from '../navigation/useOpenRoute'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import { useStartChannelConversation } from '../facades/channels/hooks'
import { useSendMessageToThread } from '../facades/messages/hooks'
import type { SecretRecord } from '../facades/secrets/hooks'
import { readChannelComposeReturnTo } from '../lib/channel-compose-navigation'
import type { Recipient } from '../lib/channel-compose-recipients'
import { usePhoneLayout } from '../navigation/mobile-shell'
import { useFileDrop } from '../hooks/useFileDrop'
import { OverlayOwnerProvider } from '../components/overlays/overlay-owner'
import { OverlayPortal } from '../components/overlays/OverlayPortal'
import { useOverlay } from '../components/overlays/useOverlay'
import type { AgentMention, MentionInputHandle } from '../components/shared/MentionInput'
import { DropZoneOverlay } from '../components/shared/DropZoneOverlay'
import { OversizePasteDialog } from '../components/shared/OversizePasteDialog'
import { useComposerTextLimit } from '../components/features/channels/useComposerTextLimit'
import { QueryState } from '../components/shared/QueryState'
import { FormError } from '../components/shared/FormActions'
import { ComposerPolicyContext, useComposerPolicy } from '../components/features/channels/composer-policy'
import { RecipientBar } from '../components/shared/RecipientBar'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { ChannelComposer } from '../components/features/channels/ChannelComposer'
import { useChannelConversationAddressBook } from '../components/features/channels/useChannelConversationAddressBook'
import { useComposerAttachments } from '../components/features/channels/useComposerAttachments'
import { draftText } from '../components/features/channels/composer-mention-draft'
import { openingMentions } from '../components/features/channels/mention-invite'
import { NO_MENTION_INVITE } from '../components/features/channels/useMentionInviteGate'
import { useSecretCapture } from '../components/features/channels/useSecretCapture'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { formErrorMessage } from '../facades/forms/form-errors'
import { useDraft } from '../hooks/useDraft'
import {
  channelConversationDraftIsEmpty,
  channelConversationDraftKey,
  emptyChannelConversationDraft,
  newChannelConversationMessageId,
  reviveChannelConversationDraft,
  type ChannelConversationDraft,
} from '../components/features/channels/channel-conversation-draft'
import {
  composerAttachmentIdsMatch,
  isDefinitiveSendRefusal,
  isSendAccessRefusal,
  storableComposerAttachments,
} from '../components/features/channels/composer-draft'

type ComposeError = { kind: 'recipient' } | { kind: 'start' | 'send'; message: string }

export const ChannelConversationComposePage = () => {
  const { t } = useTranslation('channels')
  const { t: tSettings } = useTranslation('settings')
  const { t: tAgents } = useTranslation('agents')
  const { t: tCommon } = useTranslation('common')
  const policy = useComposerPolicy()
  const location = useLocation()
  const navigate = useOpenRoute()
  const phoneLayout = usePhoneLayout()
  const { me, token } = useAuthSession()
  const startConversation = useStartChannelConversation()
  const sendMessage = useSendMessageToThread()
  const sending = useRef(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  // A credential in the first message is stopped for the vault as in every
  // composer. There is no room yet, so the capture offers Personal only: the
  // room the send creates is stored in the team's own project whoever it
  // addresses, which says nothing about who is being written to, and a
  // project secret is listed to every member of that project.
  const {
    capture: secretCapture,
    dismiss: dismissSecretCapture,
    intercept: interceptSecret,
    release: releaseSecret,
  } = useSecretCapture({ projectId: null })
  const mentionRef = useRef<MentionInputHandle>(null)
  const addressInputRef = useRef<HTMLInputElement>(null)
  const composerDraftKey = channelConversationDraftKey()
  const draft = useDraft<ChannelConversationDraft>(composerDraftKey, {
    initial: emptyChannelConversationDraft,
    isEmpty: channelConversationDraftIsEmpty,
    revive: reviveChannelConversationDraft,
  })
  const message = draft.draft.text
  const recipients = draft.draft.recipients
  const sendAttempt = draft.draft.sendAttempt
  const setDraft = draft.setDraft
  const draftRevision = draft.revision
  const attachments = useComposerAttachments()
  const addFiles = attachments.addFiles
  const [attachmentsRevisionReady, setAttachmentsRevisionReady] = useState<number | null>(null)
  const [error, setError] = useState<ComposeError | null>(null)
  const isPending = isSubmitting || startConversation.isPending || sendMessage.isPending
  const hasUnresolvedAttempt = Boolean(draft.draft.sendAttempt) && !isPending
  const activeDraftContextRef = useRef({ draftKey: composerDraftKey, generation: 0 })
  const activeAttemptIdRef = useRef(sendAttempt?.clientMessageId ?? null)
  if (activeDraftContextRef.current.draftKey !== composerDraftKey) {
    activeDraftContextRef.current = {
      draftKey: composerDraftKey,
      generation: activeDraftContextRef.current.generation + 1,
    }
    activeAttemptIdRef.current = null
  }
  useEffect(() => () => {
    activeDraftContextRef.current = {
      ...activeDraftContextRef.current,
      generation: activeDraftContextRef.current.generation + 1,
    }
    activeAttemptIdRef.current = null
  }, [])

  const setMessage = useCallback((value: string) => {
    if (sending.current || sendAttempt) return
    setDraft((current) => ({ ...current, ...draftText(value, mentionRef.current) }))
  }, [sendAttempt, setDraft])
  const { oversizeDialog, setOversizePaste } = useComposerTextLimit(mentionRef, message, setMessage)
  const setRecipients = useCallback((value: Recipient[]) => {
    if (sending.current || sendAttempt) return
    setDraft((current) => ({ ...current, recipients: value }))
    // A failed start describes the previous address. Locked attempts cannot reach this edit.
    setError((current) => current?.kind === 'send' ? current : null)
  }, [sendAttempt, setDraft])
  const dropFiles = useCallback((files: File[]) => {
    if (!sending.current && !sendAttempt) addFiles(files)
  }, [addFiles, sendAttempt])
  const drop = useFileDrop(dropFiles)

  useEffect(() => {
    if (draftRevision === 0 && !draft.restored) {
      attachments.restoreStaged([])
      setAttachmentsRevisionReady(0)
      return
    }
    mentionRef.current?.setText(draft.draft.text, draft.draft.mentionRanges)
    attachments.restoreStaged(draft.draft.attachments)
    setAttachmentsRevisionReady(draftRevision)
    // The uncontrolled editor and staged files sync only on useDraft replacements, not typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachments.restoreStaged, draft.restored, draftRevision])

  useEffect(() => {
    if (attachmentsRevisionReady !== draftRevision) return
    const staged = storableComposerAttachments(attachments.staged)
    setDraft((current) => current.sendAttempt
      || !composerAttachmentIdsMatch(current.attachments, draft.draft.attachments)
      || composerAttachmentIdsMatch(current.attachments, staged)
      ? current
      : { ...current, attachments: staged })
  }, [attachments.staged, attachmentsRevisionReady, draft.draft.attachments, draftRevision, setDraft])

  const returnTo = readChannelComposeReturnTo(location.state)
  const close = useCallback(() => {
    void navigate(returnTo, { replace: true })
  }, [navigate, returnTo])
  // Phone navigation owns Back; on split, the route is a centred modal.
  const overlay = useOverlay({
    id: 'channel-conversation-compose',
    initialFocusRef: addressInputRef,
    kind: 'modal',
    label: t('compose.close'),
    onClose: close,
    open: !phoneLayout,
  })

  const { agents, blocked, mentionEntities, people, roster, selfOption, unavailable, users } =
    useChannelConversationAddressBook(me?.user.id, recipients)
  const holdSend = policy.holdSend || (!sendAttempt && blocked)

  // A restored retry or masked draft may no longer be in the editor.
  const restoreText = useCallback((text: string) => {
    if (!text || mentionRef.current?.getText().trim()) return
    mentionRef.current?.setText(text)
    setMessage(text)
  }, [setMessage])

  const runAttempt = useCallback(async (
    attempt: NonNullable<ChannelConversationDraft['sendAttempt']>,
    isRetry: boolean,
    initialDraft?: ChannelConversationDraft,
  ) => {
    if (attempt.creditBudgetIntentInvalid) {
      setError({ kind: 'send', message: t('composer.creditCapInvalid') })
      return
    }
    if (sending.current || !composerDraftKey) return
    sending.current = true
    setIsSubmitting(true)
    const attemptContext = activeDraftContextRef.current
    activeAttemptIdRef.current = attempt.clientMessageId
    const isCurrentAttempt = () =>
      activeDraftContextRef.current === attemptContext
      && activeAttemptIdRef.current === attempt.clientMessageId
    let messageRequested = false
    try {
      if (initialDraft) {
        // Opening a room cannot post a message. Leaving during this step must restore an editable draft.
        draft.setDraft(initialDraft)
        await draft.flush()
      }
      if (!isCurrentAttempt()) return

      let resolvedAttempt = attempt
      if (!resolvedAttempt.channelId || !resolvedAttempt.threadId) {
        const channel = await startConversation.mutateAsync({
          agentIds: resolvedAttempt.recipients
            .filter((recipient) => recipient.kind === 'agent')
            .map((recipient) => recipient.id),
          userIds: resolvedAttempt.recipients
            .filter((recipient) => recipient.kind === 'user')
            .map((recipient) => recipient.id),
        })
        if (!isCurrentAttempt()) return
        resolvedAttempt = {
          ...resolvedAttempt,
          channelId: channel.id,
          threadId: channel.defaultThreadId,
        }
        const persistedAttempt = resolvedAttempt
        draft.setDraft((current) => {
          if (current.sendAttempt && current.sendAttempt.clientMessageId !== attempt.clientMessageId) return current
          return { ...current, sendAttempt: persistedAttempt }
        })
        await draft.flush()
      }
      if (!isCurrentAttempt()) return
      messageRequested = true
      await sendMessage.mutateAsync({
        agentMentions: resolvedAttempt.agentMentions,
        channelMentionUserIds: resolvedAttempt.channelMentionUserIds,
        attachmentIds: resolvedAttempt.attachmentIds,
        clientMessageId: resolvedAttempt.clientMessageId,
        content: resolvedAttempt.content,
        ...(resolvedAttempt.creditBudgetIntent
          ? { creditBudgetIntent: resolvedAttempt.creditBudgetIntent }
          : {}),
        threadId: resolvedAttempt.threadId!,
      })
      if (!isCurrentAttempt()) return
      attachments.clearStaged()
      draft.clear()
      activeAttemptIdRef.current = null
      mentionRef.current?.clear()
      void navigate(`/channels/${resolvedAttempt.channelId}/threads/${resolvedAttempt.threadId}`, { replace: true })
    } catch (err) {
      if (!isCurrentAttempt()) return
      restoreText(attempt.content)
      const definitiveRefusal = !messageRequested || (!isRetry && isDefinitiveSendRefusal(err))
      if (definitiveRefusal) {
        draft.setDraft((current) => {
          if (current.sendAttempt?.clientMessageId !== attempt.clientMessageId) return current
          const next = { ...current }
          delete next.sendAttempt
          return next
        })
        activeAttemptIdRef.current = null
      }
      setError(definitiveRefusal || isSendAccessRefusal(err)
        ? { kind: messageRequested ? 'send' : 'start', message: formErrorMessage(err, t('compose.startError')) } : null)
    } finally {
      sending.current = false
      setIsSubmitting(false)
    }
  }, [attachments, composerDraftKey, draft, navigate, restoreText, sendMessage, startConversation, t])

  const submit = useCallback(
    async (rawText: string, agentMentions: AgentMention[] = []) => {
      const existingAttempt = draft.draft.sendAttempt
      if (existingAttempt) {
        await runAttempt(existingAttempt, true)
        return
      }
      if (holdSend) return
      const content = rawText.trim()
      const attachmentIds = attachments.attachmentIds
      // Text, finished uploads, or both — the same rule as every composer.
      if ((!content && attachmentIds.length === 0) || sending.current) {
        return
      }
      // Shortening only edits the draft. It does not need an address, but
      // the full text must still pass through capture before the preview.
      const needsShortening = content.length > CHAT_MESSAGE_MAX_CHARS
      if (!needsShortening && recipients.length === 0) {
        restoreText(content)
        setError({ kind: 'recipient' })
        addressInputRef.current?.focus()
        return
      }
      setError(null)
      // Before the conversation is started, not only before the message, so a
      // discarded credential leaves no conversation behind. Its words are not
      // put back: the capture is the one place the value may stay. The staged
      // files stay for the masked resend.
      if (interceptSecret(content, { agentMentions, replacementMode: 'message' })) {
        mentionRef.current?.clear()
        setMessage('')
        return
      }
      if (needsShortening) {
        restoreText(content)
        setOversizePaste(content, true)
        return
      }
      const editorDraft = draftText(rawText, mentionRef.current)
      const mentions = openingMentions(
        rawText, editorDraft.mentionRanges ?? [], agentMentions, recipients, users, me?.user.id,
      )
      if (!mentions) {
        setError({ kind: 'send', message: t('child.mentionInvite.ambiguous') })
        return
      }
      const attempt = {
        ...mentions,
        attachmentIds,
        clientMessageId: newChannelConversationMessageId(),
        content,
        recipients,
      }
      await runAttempt(attempt, false, {
        attachments: storableComposerAttachments(attachments.staged),
        recipients,
        ...editorDraft,
      })
    },
    [attachments, draft.draft, holdSend, interceptSecret, me?.user.id, recipients, restoreText, runAttempt, setMessage,
      setOversizePaste, t, users],
  )

  // Saved to the vault: the masked text starts the conversation like any
  // first message, so a start that fails puts the masked words back.
  const confirmSecretCapture = useCallback(
    async (secret: SecretRecord) => {
      const turn = releaseSecret(secret)
      if (turn) await submit(turn.content, turn.agentMentions)
    },
    [releaseSecret, submit],
  )

  if (!me) {
    return null
  }

  return (
    <OverlayPortal active={!phoneLayout}>
      <div
        {...(phoneLayout ? {} : overlay.scrimProps)}
        className={phoneLayout
          ? 'fixed inset-0 bg-[color:var(--main)]'
          : 'fixed inset-0 flex items-center justify-center bg-[var(--scrim-strong)] p-6 backdrop-blur-sm'}
        role="presentation"
        style={overlay.layerStyle}
      >
        <div
          aria-labelledby="channel-conversation-compose-title"
          aria-modal={phoneLayout ? undefined : true}
          className={phoneLayout
            ? 'relative flex h-[100dvh] min-h-0 w-full flex-col bg-[color:var(--main)] pb-[env(safe-area-inset-bottom,0px)] pt-[env(safe-area-inset-top,0px)]'
            : 'relative flex h-[46rem] max-h-[calc(100dvh-3rem)] min-h-0 w-full max-w-3xl flex-col overflow-hidden bg-[color:var(--main)] admin-dialog-panel'}
          ref={overlay.panelRef}
          role="dialog"
          tabIndex={phoneLayout ? undefined : -1}
          {...drop.dropHandlers}
        >
          {/* On split this panel is a modal, so what the composer anchors to
              it — the emoji picker — takes the modal-owned layer rather than
              opening under this scrim (docs/navigation/overlays.md). On single
              it is an ordinary screen and owns nothing. */}
          <OverlayOwnerProvider value={phoneLayout ? null : 'modal'}>
            {/* The one header, at the shell's height rather than this flow's
                own 58px. A Flow returning to an explicit address owns its
                Back, so on the single layout the leading control is this
                page's close; on split — where the flow is a centred dialog —
                the same action is a Close in the actions lane. */}
            <ScreenHeader
              actions={phoneLayout ? [] : [{
                compact: true,
                icon: 'x',
                id: 'close-compose',
                label: t('compose.close'),
                onSelect: close,
                priority: 100,
              }]}
              backLabel={t('compose.back')}
              flowOwnsBack
              onBack={phoneLayout ? close : undefined}
              title={t('compose.title')}
              titleId="channel-conversation-compose-title"
            />

            <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
              {/* One address book: people and agents are offered side by side,
                  and any mix of them can be addressed in the same message. */}
              <div className="flex-shrink-0 px-5 pt-5">
                {!sendAttempt && (people.isError || roster.isError) && (
                  <QueryState
                    className="py-2"
                    query={people.isError ? people : roster}
                    errorLabel={people.isError ? tSettings('people.peopleLoadFailed') : tAgents('detail.loadFailed')}
                    loadingLabel={tCommon('loading')}
                  >
                    {() => null}
                  </QueryState>
                )}
                <FormError>{!sendAttempt && unavailable ? t('userInfo.conversationUnavailable') : undefined}</FormError>
                <RecipientBar
                  agents={agents}
                  autoFocus
                  inputRef={addressInputRef}
                  label={t('compose.to')}
                  disabled={isPending || hasUnresolvedAttempt}
                  // People are listed first, so a short cap would push every
                  // agent out of reach until the person typed; the list
                  // scrolls instead.
                  limit={50}
                  onChange={setRecipients}
                  placeholder={t('compose.searchRecipients')}
                  recipients={recipients}
                  searchReady={people.isSuccess && roster.isSuccess && !people.isFetching && !roster.isFetching}
                  self={selfOption}
                  token={token}
                  users={users}
                />
              </div>

              {/* Shared composer for first messages and existing conversations. */}
              <div className="mt-auto flex-shrink-0">
                <ComposerPolicyContext.Provider value={{ ...policy, holdSend }}>
                  <ChannelComposer
                    attachments={attachments}
                    isSendPending={isPending}
                    hasUnresolvedAttempt={hasUnresolvedAttempt}
                    mentionEntities={mentionEntities}
                    mentionRanges={draft.draft.mentionRanges}
                    mentionRef={mentionRef}
                    message={message}
                    onChangeMessage={setMessage}
                    onInsertAtSign={() => mentionRef.current?.insertAtSign()}
                    onInsertEmoji={(emoji) => {
                      mentionRef.current?.insertText(emoji)
                      mentionRef.current?.focus()
                    }}
                    onInsertHashSign={() => mentionRef.current?.insertHashSign()}
                    onOversizePaste={setOversizePaste}
                    onSubmitForm={(event) => {
                      event?.preventDefault()
                      void submit(
                        mentionRef.current?.getText() ?? message,
                        mentionRef.current?.getAgentMentions() ?? [],
                      )
                    }}
                    onSubmitText={(text, agentMentions) => void submit(text, agentMentions)}
                    placeholder={t('compose.messagePlaceholder')}
                    sendError={error?.kind === 'recipient' ? t('compose.chooseRecipient') : error?.message ?? null}
                    // The questions a send can raise in an existing conversation
                    // do not arise before one exists. Every mention here names a
                    // recipient, and the send makes each a member, so nobody can
                    // be mentioned in from outside and no agent is left unbound.
                    // A typed credential needs no conversation, so its capture
                    // is the one every composer shows.
                    mentionInvite={NO_MENTION_INVITE}
                    pendingAgentInvites={[]}
                    invitingAgentId={null}
                    inviteErrors={{}}
                    onInvitePendingAgent={() => undefined}
                    onDismissPendingAgent={() => undefined}
                    secretCapture={secretCapture}
                    onConfirmSecretCapture={confirmSecretCapture}
                    onDismissSecretCapture={dismissSecretCapture}
                  />
                </ComposerPolicyContext.Provider>
              </div>
            </div>

            <OversizePasteDialog {...oversizeDialog} />
            <DropZoneOverlay active={drop.isDragging} label={t('compose.dropFiles')} />
          </OverlayOwnerProvider>
        </div>
      </div>
    </OverlayPortal>
  )
}
