import { WaitingOnYou } from '../WaitingOnYou'
import { Skeleton } from '../../../primitives/Skeleton'
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import type { AgentRecord, ChannelRecord, UserRecord } from '../../../../lib/api-client'
import type { PendingStreamMessage } from '../../../../facades/threads/thinking'
import type { useReplyThread } from '../useReplyThread'
import { useFileDrop } from '../../../../hooks/useFileDrop'
import { useStickToBottom } from '../../../../hooks/useStickToBottom'
import { SidePanelShell } from '../../../shared/SidePanelShell'
import { DropZoneOverlay } from '../../../shared/DropZoneOverlay'
import { OversizePasteDialog } from '../../../shared/OversizePasteDialog'
import type { MentionEntity } from '../../../shared/MentionInput'
import type { AvatarSources } from '../../../shared/UserAvatar'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { useMessageJump } from '../useMessageJump'
import { AlsoSendToChannel } from '../AlsoSendToChannel'
import { ChannelComposer } from '../ChannelComposer'
import { ChannelMessageFeed } from '../ChannelMessageFeed'
import { buildFeedItems } from '../channel-feed'
import { useAgentLivenessHint } from '../useAgentLivenessHint'
import { replyComposerDraftKey } from '../composer-draft'
import { useChannelComposer } from '../useChannelComposer'
import { useResearchComposerButton } from '../../deep-water/useResearchComposerButton'
import { useChannelMessageActions } from '../useChannelMessageActions'
import { useFeedSteering } from '../useFeedSteering'
import { ExecutorLeaseIndicator } from '../../executors/ExecutorLeaseIndicator'
import { useArrivalComposerFocus } from './useArrivalComposerFocus'

export interface ThreadReplyPanelProps {
  activeChannel: ChannelRecord
  agentMap: Map<string, AgentRecord>
  channelUsers: UserRecord[]
  // Every live run of the conversation: a one-on-one room's agent working on
  // another exchange is what this composer's "after it finishes" says.
  conversationPendingMessages: PendingStreamMessage[]
  // Structural fact from the page: the channel has at least one agent that
  // could pick a reply up, so the ambient liveness hint is worth showing.
  hasRespondingAgent: boolean
  // The panel inherits the page's conversation kind so agent naming (e.g. the
  // Personal Assistant fallback) matches the main feed.
  isPersonalAssistantConversation: boolean
  isExternalAgentConversation: boolean
  meAvatar: AvatarSources
  meDisplayName: string
  meUserId: string
  mentionEntities: MentionEntity[]
  // Live agent runs whose reply will land in THIS reply thread — the page
  // filters the thread stream by anchor before handing them down.
  pendingMessages: PendingStreamMessage[]
  renderContent: (text: string) => ReactNode
  thread: ReturnType<typeof useReplyThread>
  token: string | null
}

// One arrow-key press on the thread separator steps the width by this much;
// Home/End jump to the widest/narrowest allowed widths.
const channelLabel = (channel: ChannelRecord): string =>
  channel.type === 'dm' ? channel.label : `#${channel.label}`

// Right-hand reply-thread panel (#233): one component whose classes adapt at
// the breakpoints — in-flow third pane at >=1280px (drag-resizable via the
// left-edge separator), fixed overlay with scrim at 900–1279px, full-screen
// below 900px. The width comes from a CSS variable so the inline style never
// fights the full-screen class.
export const ThreadReplyPanel = ({
  activeChannel,
  agentMap,
  channelUsers,
  conversationPendingMessages,
  hasRespondingAgent,
  isPersonalAssistantConversation,
  isExternalAgentConversation,
  meAvatar,
  meDisplayName,
  meUserId,
  mentionEntities,
  pendingMessages,
  renderContent,
  thread,
  token,
}: ThreadReplyPanelProps) => {
  const { t, i18n } = useTranslation('channels')
  const { t: commonT } = useTranslation('common')
  const {
    activeThreadId,
    closeThread,
    isClosing,
    openRootMessageId,
    panelWidth,
    persistPanelWidth,
    repliesQuery,
    resizePanel,
    resizePanelWithKeyboard,
    rootQuery,
    viewportWidth,
  } = thread
  const root = rootQuery.data?.message ?? null
  const replies = useMemo(() => repliesQuery.data ?? [], [repliesQuery.data])
  const [alsoSendToChannel, setAlsoSendToChannel] = useState(false)

  const getSendExtras = useCallback(
    () => ({ alsoSendToChannel, rootMessageId: openRootMessageId ?? undefined }),
    [alsoSendToChannel, openRootMessageId],
  )
  const {
    message,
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
    activeChannel,
    // The container thread the reply hangs off — `useReplyThread` already
    // resolves it from the route, so a reply inside a conversation posts into
    // that conversation rather than into the room's General thread.
    activeThreadId,
    currentUserId: meUserId,
    // A reply thread is its own conversation, so its draft is keyed by the root
    // message — closing the panel keeps the half-written reply.
    draftKey: replyComposerDraftKey(openRootMessageId),
    getSendExtras,
  })
  // The panel is its own drop target in every responsive mode (in-flow pane,
  // overlay, full screen) — files land on the reply composer, not the channel.
  // Disabled while there is no composer to stage them in.
  const replyDrop = useFileDrop(attachments.addFiles,
    !root || Boolean(root.deletedAt) || root.requiresConfirmation === true
    || activeChannel.viewerCanPost === false || isSendPending || hasUnresolvedAttempt)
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
  } = useChannelMessageActions(activeThreadId)

  // Escape closes the panel — except while typing in the composer, where
  // Escape belongs to the input/mention menu.
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || mentionInvite.prompt) {
        return
      }
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) {
        return
      }
      closeThread()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [closeThread, mentionInvite.prompt])

  // Render the root and replies as one continuous conversation. Rendering them
  // as separate feeds created a reply-count separator directly above the date
  // separator, even for a simple one-message reply.
  const threadMessages = useMemo(
    () => (root ? [root, ...replies] : []),
    [replies, root],
  )
  const threadFeedItems = useMemo(() => buildFeedItems(threadMessages, i18n.language), [threadMessages, i18n.language])
  // Same ambient hint as the channel feed, scoped to this reply thread: the
  // page already filtered `pendingMessages` to runs replying here, so a bubble
  // in this panel hides the hint instead of stacking with it.
  const liveness = useAgentLivenessHint({
    hasRespondingAgent,
    meUserId,
    messages: threadMessages,
    pendingMessages,
    surfaceKey: openRootMessageId ?? undefined,
  })
  const markReplySent = liveness.markSent

  // Same stick-to-bottom behaviour as the channel feed: the panel opens on the
  // newest reply and follows growing rows until the reader scrolls up.
  // Research started here comes back under this reply thread's root.
  const researchButton = useResearchComposerButton(message, { rootMessageId: openRootMessageId })
  const threadScroll = useStickToBottom(openRootMessageId, true, {
    failed: repliesQuery.isFetchNextPageError,
    hasMore: Boolean(repliesQuery.hasNextPage),
    isLoading: repliesQuery.isFetchingNextPage,
    itemCount: replies.length,
    loadMore: () => repliesQuery.fetchNextPage({ cancelRefetch: false }),
    pageCount: repliesQuery.pageCount,
  })

  const messageJump = useMessageJump({
    container: threadScroll.container,
    enabled: Boolean(activeThreadId) && !isClosing,
    loaded: rootQuery.isSuccess && repliesQuery.pageCount > 0,
    messages: threadMessages,
    scopeKey: `${activeThreadId}:${openRootMessageId}`,
    releasePin: threadScroll.releasePin,
    history: {
      failed: repliesQuery.isFetchNextPageError,
      hasMore: Boolean(repliesQuery.hasNextPage),
      isLoading: repliesQuery.isFetching,
      itemCount: replies.length,
      loadMore: () => repliesQuery.fetchNextPage({ cancelRefetch: false, throwOnError: true }),
      pageCount: repliesQuery.pageCount,
    },
  })
  const rootDeleted = Boolean(root?.deletedAt)
  const replyCanPost = Boolean(root) && !rootDeleted && !root?.requiresConfirmation
    && activeChannel.viewerCanPost !== false
  const focusReplyComposer = useCallback(() => mentionRef.current?.focus(), [mentionRef])
  // Opened from the main chat's "Open thread" row: the caret is in the composer.
  useArrivalComposerFocus(focusReplyComposer, replyCanPost)
  const roomAgents = useMemo(
    () => [...agentMap.values()].filter((agent) => agent.channelIds.includes(activeChannel.id)),
    [activeChannel.id, agentMap],
  )
  // The main chat's steering predicate on this reply thread's exchange.
  const steering = useFeedSteering({
    activeChannel, activeThreadId, agents: roomAgents, canPost: replyCanPost, currentUserId: meUserId,
    exchangeRootId: openRootMessageId ?? null,
    idlePlaceholder: t('thread.replyPlaceholder'), jumpHere: messageJump.jumpToMessage, messages: threadMessages,
    openThread: thread.openThread, pending: conversationPendingMessages, users: channelUsers,
  })
  // A room's local-apps launch carries into its own reply thread, so this is
  // the composer its holder keeps using: their lease sits in its toolbar,
  // exactly as the main composer's does. The server answers anyone else with
  // nothing, and the indicator keeps only the lease launched at this root (or
  // one covering the whole thread).
  const leaseAgents = useMemo(() => [...agentMap.values()], [agentMap])
  const executorLeaseIndicator = activeThreadId && openRootMessageId ? (
    <ExecutorLeaseIndicator agents={leaseAgents} rootMessageId={openRootMessageId} threadId={activeThreadId} />
  ) : null


  return (
    <>
      <SidePanelShell
      fill={Boolean(activeChannel.dashboardId)}
        ariaLabel={root?.requiresConfirmation ? t('overhaul.announcement') : t('overhaul.thread')}
        containerProps={replyDrop.dropHandlers}
        isClosing={isClosing}
        onClose={closeThread}
        panelWidth={panelWidth}
        persistPanelWidth={persistPanelWidth}
        resizePanel={resizePanel}
        resizePanelWithKeyboard={resizePanelWithKeyboard}
        viewportWidth={viewportWidth}
      >
        <ScreenHeader role="panel" flowOwnsBack onBack={closeThread}
          backLabel={commonT('threadPanel.backToChannel')}
          title={commonT(root?.requiresConfirmation ? 'threadPanel.announcement' : 'threadPanel.thread')}
          subtitle={channelLabel(activeChannel)} />

        {rootQuery.isLoading ? (
          <Skeleton className="p-5" label={t('thread.loading')} variant="feed" />
        ) : rootQuery.isError || !root ? (
          <div className="flex flex-col items-start gap-3 p-5">
            <p className="text-sm text-[color:var(--tx2)]">
              {t('thread.loadError')}
            </p>
            <button
              className="admin-button admin-button-secondary h-8 px-3 text-xs"
              onClick={closeThread}
              type="button"
            >
              {t('thread.backToChannel')}
            </button>
          </div>
        ) : (
          <>
            <div
              className="min-h-0 flex-1 overflow-y-auto"
              data-testid="thread-panel-replies"
              ref={threadScroll.containerRef}
            >
              <div ref={threadScroll.contentRef}>
                {rootDeleted ? (
                  <div className="mx-4 mt-3 rounded-lg border border-dashed border-[color:var(--sep)] px-3 py-2 text-xs text-[color:var(--tx3)]">
                    {t('thread.deletedRoot')}
                  </div>
                ) : null}
                <ChannelMessageFeed key={openRootMessageId}
                  readOnly={activeChannel.viewerCanPost === false}
                  channelAdminOnlyPosting={activeChannel.adminOnlyPosting}
                  viewerCanConfigureAnnouncements={activeChannel.viewerCanConfigureAnnouncements}
                  channel={activeChannel}
                  channelId={activeChannel.id}
                  agentById={agentMap}
                  agentMap={agentMap}
                  channelUsers={channelUsers}
                  personalAssistantPresences={activeChannel.personalAssistantPresences}
                  editingContent={editingContent}
                  editingMessageId={editingMessageId}
                  feedItems={threadFeedItems}
                  revealMessageId={messageJump.revealMessageId}
                  historyStatus={{
                    hasOlder: Boolean(repliesQuery.hasNextPage),
                    isLoadingOlder: repliesQuery.isFetchingNextPage,
                    olderLoadFailed: repliesQuery.isFetchNextPageError,
                    retryOlder: threadScroll.loadOlder,
                  }}
                  isExternalAgentConversation={isExternalAgentConversation}
                  isPersonalAssistantConversation={isPersonalAssistantConversation}
                  meAvatar={meAvatar}
                  meDisplayName={meDisplayName}
                  meUserId={meUserId}
                  optimisticMessages={optimisticMessages}
                  pendingMessages={pendingMessages}
                  renderContent={renderContent}
                  showLivenessHint={liveness.visible}
                  steering={steering.feed}
                  thinkingSurface="thread"
                  threadId={activeThreadId}
                  token={token}
                  updatePending={updatePending}
                  onAddReaction={addReaction}
                  onCancelEdit={cancelEdit}
                  onChangeEditingContent={changeEditingContent}
                  onConfirmDelete={confirmDelete}
                  onStartEdit={startEdit}
                  onSubmitEdit={(messageId) => void submitEdit(messageId)}
                />
              </div>
            </div>

            {rootDeleted ? (
              <div className="flex-shrink-0 px-5 pb-[14px] text-xs text-[color:var(--tx3)]">
                {t('thread.deletedReply')}
              </div>
            ) : root.requiresConfirmation ? (
              <div className="flex-shrink-0 px-5 pb-[14px] text-xs text-[color:var(--tx3)]">
                {t('overhaul.confirmAnnouncement')}
              </div>
            ) : activeChannel.scope === 'clients' ? null : activeChannel.viewerCanPost === false ? (
              <div className="flex-shrink-0 px-5 pb-[14px] text-xs text-[color:var(--tx3)]">
                {activeChannel.adminOnlyPosting
                  ? t('overhaul.adminsReplyOnly')
                  : t('overhaul.joinToReply')}
              </div>
            ) : (
              <>
                {activeThreadId && openRootMessageId ? <WaitingOnYou channelId={activeChannel.id}
                  threadId={activeThreadId} rootMessageId={openRootMessageId}
                  onJump={({ messageId }) => messageJump.jumpToMessage(messageId)} /> : null}
                <AlsoSendToChannel
                  checked={alsoSendToChannel}
                  disabled={isSendPending || hasUnresolvedAttempt}
                  label={t('thread.alsoSendTo', { channel: channelLabel(activeChannel) })}
                  className="flex-shrink-0"
                  onChange={setAlsoSendToChannel}
                />
                <ChannelComposer
                  attachments={attachments}
                  executorLeaseIndicator={executorLeaseIndicator}
                  isSendPending={isSendPending}
                  hasUnresolvedAttempt={hasUnresolvedAttempt}
                  sendError={sendError}
                  mentionEntities={mentionEntities}
                  mentionRef={mentionRef}
                  message={message}
                  placeholder={steering.placeholder}
                  onChangeMessage={setMessage}
                  onInsertAtSign={() => mentionRef.current?.insertAtSign()}
                  onInsertEmoji={insertEmoji}
                  onInsertHashSign={() => mentionRef.current?.insertHashSign()}
                  onOversizePaste={(paste) => setOversizePaste(paste)}
                  onConfirmSecretCapture={confirmSecretCapture}
                  onDismissSecretCapture={dismissSecretCapture}
                  mentionInvite={mentionInvite}
                  onSubmitForm={(event) => {
                    threadScroll.pinToBottom()
                    markReplySent()
                    void sendMessageSubmit(event)
                  }}
                  onSubmitText={(text, agentMentions) => {
                    threadScroll.pinToBottom()
                    markReplySent()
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
              </>
            )}
          </>
        )}

        <DropZoneOverlay active={replyDrop.isDragging} label={t('thread.dropFiles')} />
      </SidePanelShell>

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
