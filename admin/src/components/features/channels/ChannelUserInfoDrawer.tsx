import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import { useOpenDm } from '../../../facades/channels/hooks'
import { useThreadMessages, useThreadStream } from '../../../facades/threads/hooks'
import type { AgentRecord, ChannelRecord, UserRecord } from '../../../lib/api-client'
import type { AvatarSources } from '../../shared/UserAvatar'
import { UserAvatar } from '../../shared/UserAvatar'
import { OversizePasteDialog } from '../../shared/OversizePasteDialog'
import { Sheet } from '../../overlays/Sheet'
import type { MentionEntity } from '../../shared/MentionInput'
import { ChannelComposer } from './ChannelComposer'
import { ChannelMessageFeed } from './ChannelMessageFeed'
import { buildFeedItems } from './channel-feed'
import { type MessageUserIdentity } from './channel-participants'
import { channelComposerDraftKey } from './composer-draft'
import { useChannelComposer } from './useChannelComposer'
import { useChannelMessageActions } from './useChannelMessageActions'
import { useStickToBottom } from '../../../hooks/useStickToBottom'
import { useResearchComposerButton } from '../deep-water/useResearchComposerButton'

type ChannelUserInfoDrawerProps = {
  agents: AgentRecord[]
  meAvatar: AvatarSources
  meDisplayName: string
  meUserId: string
  onClose: () => void
  target: MessageUserIdentity | null
  token: string | null
  users: UserRecord[]
}

const emptyMentions: MentionEntity[] = []

const toAvatarSources = (
  user: MessageUserIdentity | UserRecord,
): AvatarSources => ({
  avatarAttachmentId: user.avatarAttachmentId ?? undefined,
  avatarUrl: user.avatarUrl ?? undefined,
  userId: user.id,
})

export const ChannelUserInfoDrawer = ({
  agents,
  meAvatar,
  meDisplayName,
  meUserId,
  onClose,
  target,
  token,
  users,
}: ChannelUserInfoDrawerProps) => {
  const { t, i18n } = useTranslation('channels')
  const { mutate: openDirectMessage } = useOpenDm()
  const [dmChannel, setDmChannel] = useState<ChannelRecord | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)

  const user = useMemo(() => {
    if (!target) {
      return null
    }

    const fullUser = users.find((entry) => entry.id === target.id)
    return {
      ...target,
      activeStatus: fullUser?.activeStatus,
      avatarAttachmentId: fullUser?.avatarAttachmentId ?? target.avatarAttachmentId,
      avatarUrl: fullUser?.avatarUrl ?? target.avatarUrl,
      email: fullUser?.email,
      role: fullUser?.role,
      displayName: fullUser?.displayName ?? target.displayName,
    }
  }, [target, users])

  useEffect(() => {
    if (!target) {
      setDmChannel(null)
      setOpenError(null)
      return
    }

    let cancelled = false
    setDmChannel(null)
    setOpenError(null)
    openDirectMessage(target.id, {
      onError: () => {
        if (!cancelled) {
          setOpenError(t('userInfo.conversationUnavailable'))
        }
      },
      onSuccess: (channel) => {
        if (!cancelled) {
          setDmChannel(channel)
        }
      },
    })

    return () => {
      cancelled = true
    }
  }, [openDirectMessage, t, target])

  const messageHistory = useThreadMessages(dmChannel?.defaultThreadId)
  // Memoised so the empty-array fallback is not a fresh literal on every
  // render — three memos and a virtualiser below key off this identity.
  const threadMessages = useMemo(() => messageHistory.data ?? [], [messageHistory.data])
  const { pendingMessages } = useThreadStream(dmChannel?.defaultThreadId)
  const feedItems = useMemo(() => buildFeedItems(threadMessages, i18n.language), [threadMessages, i18n.language])
  const agentMap = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent])),
    [agents],
  )
  const renderContent = useCallback((text: string) => text, [])
  const {
    message,
    creditCap,
    canSetCreditCap,
    setCreditCap,
    setMessage,
    optimisticMessages,
    oversizePaste,
    setOversizePaste,
    mentionRef,
    isSendPending,
    hasUnresolvedAttempt,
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
    confirmSecretCapture,
    dismissSecretCapture,
    mentionInvite,
    secretCapture,
  } = useChannelComposer({
    activeChannel: dmChannel,
    // A different channel's DM, opened over this conversation: its General
    // thread is the only thread this drawer ever shows.
    activeThreadId: dmChannel?.defaultThreadId,
    currentUserId: meUserId,
    draftKey: channelComposerDraftKey(dmChannel?.id),
    threadMessages,
  })
  const {
    addReaction,
    cancelEdit,
    changeEditingContent,
    confirmDelete,
    deleteConfirm,
    editingContent,
    editingMessageId,
    startEdit,
    submitEdit,
    updatePending,
  } = useChannelMessageActions(dmChannel?.defaultThreadId)

  const drawerScroll = useStickToBottom(dmChannel?.id, true, {
    failed: messageHistory.isFetchNextPageError,
    hasMore: Boolean(messageHistory.hasNextPage),
    isLoading: messageHistory.isFetchingNextPage,
    itemCount: threadMessages.length,
    loadMore: () => messageHistory.fetchNextPage({ cancelRefetch: false }),
    pageCount: messageHistory.pageCount,
  })

  // Research started from this DM comes back to it, not to the room behind the drawer.
  const researchButton = useResearchComposerButton(message, {
    origin: dmChannel?.defaultThreadId
      ? { channelId: dmChannel.id, kind: 'thread', threadId: dmChannel.defaultThreadId }
      : null,
  })

  if (!user) {
    return null
  }

  const activeStatus = user.activeStatus?.activeNow ? user.activeStatus : null

  return (
    <>
      <Sheet onClose={onClose} open side="right" size="md" title={t('userInfo.title', { name: user.displayName })}>
        <div
          className={[
            'admin-chat-surface flex h-full w-full min-h-0 flex-col',
            'border-l border-[color:var(--sep)] bg-[color:var(--main)]',
            'shadow-[0_32px_80px_var(--scrim-strong)]',
          ].join(' ')}
        >
          <header className="flex-shrink-0 border-b border-[color:var(--sep)] px-5 pb-4 pt-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <UserAvatar
                  {...toAvatarSources(user)}
                  displayName={user.displayName}
                  ringColor="var(--main)"
                  showPresence
                  showStatus
                  size={46}
                  token={token}
                />
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-semibold text-[var(--tx)]">
                    {user.displayName}
                  </h2>
                  {user.email ? (
                    <div className="truncate text-xs text-[color:var(--tx3)]">
                      {user.email}
                    </div>
                  ) : null}
                  {activeStatus ? (
                    <div className="mt-1 flex items-center gap-1 text-xs text-[color:var(--tx2)]">
                      {activeStatus.emoji ? <span>{activeStatus.emoji}</span> : null}
                      <span className="truncate">{activeStatus.label}</span>
                    </div>
                  ) : null}
                </div>
              </div>
              <button
                className="admin-button admin-button-secondary h-9"
                onClick={onClose}
                type="button"
              >
                {t('userInfo.close')}
              </button>
            </div>
          </header>

          <div
            className="min-h-0 flex-1 overflow-y-auto py-2"
            data-testid="user-info-drawer-messages"
            ref={drawerScroll.containerRef}
          >
            <div ref={drawerScroll.contentRef}>
              {openError ? (
                <div className="px-5 py-4 text-sm text-[color:var(--danger-text)]">
                  {openError}
                </div>
              ) : null}
              {!dmChannel && !openError ? (
                <div className="px-5 py-4 text-sm text-[color:var(--tx3)]">
                  {t('userInfo.opening')}
                </div>
              ) : null}
              {dmChannel ? (
                <ChannelMessageFeed
                  channelId={dmChannel.id}
                  agentById={agentMap}
                  agentMap={agentMap}
                  editingContent={editingContent}
                  editingMessageId={editingMessageId}
                  feedItems={feedItems}
                  historyStatus={{
                    hasOlder: Boolean(messageHistory.hasNextPage),
                    isLoadingOlder: messageHistory.isFetchingNextPage,
                    olderLoadFailed: messageHistory.isFetchNextPageError,
                    retryOlder: drawerScroll.loadOlder,
                  }}
                  isPersonalAssistantConversation={false}
                  meAvatar={meAvatar}
                  meDisplayName={meDisplayName}
                  meUserId={meUserId}
                  optimisticMessages={optimisticMessages}
                  pendingMessages={pendingMessages}
                  renderContent={renderContent}
                  token={token}
                  updatePending={updatePending}
                  onAddReaction={addReaction}
                  onCancelEdit={cancelEdit}
                  onChangeEditingContent={changeEditingContent}
                  onConfirmDelete={confirmDelete}
                  onStartEdit={startEdit}
                  onSubmitEdit={(messageId) => void submitEdit(messageId)}
                />
              ) : null}
            </div>
          </div>

          {dmChannel ? (
            <ChannelComposer
              creditCap={creditCap}
              canSetCreditCap={canSetCreditCap}
              onCreditCapChange={setCreditCap}
              attachments={attachments}
              isSendPending={isSendPending}
              hasUnresolvedAttempt={hasUnresolvedAttempt}
              sendError={sendError}
              mentionEntities={emptyMentions}
              mentionRef={mentionRef}
              message={message}
              placeholder={t('userInfo.messagePlaceholder', { name: user.displayName })}
              onChangeMessage={setMessage}
              onInsertAtSign={() => mentionRef.current?.insertAtSign()}
              onInsertEmoji={insertEmoji}
              onInsertHashSign={() => mentionRef.current?.insertHashSign()}
              onOversizePaste={(paste) => setOversizePaste(paste)}
              onConfirmSecretCapture={confirmSecretCapture}
              onDismissSecretCapture={dismissSecretCapture}
              mentionInvite={mentionInvite}
              onSubmitForm={(event) => {
                drawerScroll.pinToBottom()
                void sendMessageSubmit(event)
              }}
              onSubmitText={(text, agentMentions) => {
                drawerScroll.pinToBottom()
                void sendText(text, agentMentions)
              }}
              pendingAgentInvites={pendingAgentInvites}
              invitingAgentId={invitingAgentId}
              inviteErrors={inviteErrors}
              onInvitePendingAgent={(agentId) => void invitePendingAgent(agentId)}
              onDismissPendingAgent={dismissPendingAgent}
              researchButton={researchButton}
              secretCapture={secretCapture}
            />
          ) : null}
        </div>
      </Sheet>

      {deleteConfirm}

      <OversizePasteDialog
        limit={CHAT_MESSAGE_MAX_CHARS}
        onCancel={() => setOversizePaste(null)}
        onInsertTrimmed={(trimmed) => {
          setOversizePaste(null)
          mentionRef.current?.insertText(trimmed)
        }}
        onSendAsFile={(text) => sendAsFile(text)}
        open={oversizePaste !== null}
        pastedText={oversizePaste ?? ''}
      />
    </>
  )
}
