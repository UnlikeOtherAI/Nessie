import { WaitingOnYou } from '../WaitingOnYou'
import { Skeleton } from '../../../primitives/Skeleton'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentRecord, ChannelRecord, UserRecord } from '../../../../lib/api-client'
import type { PendingStreamMessage } from '../../../../facades/threads/thinking'
import type { useReplyThread } from '../useReplyThread'
import { useFileDrop } from '../../../../hooks/useFileDrop'
import { useStickToBottom } from '../../../../hooks/useStickToBottom'
import { Button } from '../../../primitives/Button'
import { SidePanelShell } from '../../../shared/SidePanelShell'
import { DropZoneOverlay } from '../../../shared/DropZoneOverlay'
import type { MentionEntity } from '../../../shared/MentionInput'
import type { AvatarSources } from '../../../shared/UserAvatar'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { useMessageJump } from '../useMessageJump'
import { AlsoSendToChannel } from '../AlsoSendToChannel'
import { ChannelComposer } from '../ChannelComposer'
import { ChannelMessageFeed } from '../ChannelMessageFeed'
import { buildFeedItems } from '../channel-feed'
import {
  channelLabel,
  composerCoreProps,
  ComposerOversizePasteDialog,
  ConversationScrollPane,
  feedActionProps,
} from '../ConversationPane'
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
  conversationPendingMessages: PendingStreamMessage[]
  hasRespondingAgent: boolean
  isPersonalAssistantConversation: boolean
  isExternalAgentConversation: boolean
  meAvatar: AvatarSources
  meDisplayName: string
  meUserId: string
  mentionEntities: MentionEntity[]
  pendingMessages: PendingStreamMessage[]
  renderContent: (text: string) => ReactNode
  postingNotice?: ReactNode
  thread: ReturnType<typeof useReplyThread>
  token: string | null
}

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
  postingNotice,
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
  const composer = useChannelComposer({
    activeChannel,
    activeThreadId,
    currentUserId: meUserId,
    draftKey: replyComposerDraftKey(openRootMessageId),
    getSendExtras,
    loadedMessages: repliesQuery.isPlaceholderData ? undefined : replies,
  })
  const { attachments, hasUnresolvedAttempt, isSendPending, mentionInvite, mentionRef, message } = composer
  const replyDrop = useFileDrop(
    attachments.addFiles,
    !root || Boolean(root.deletedAt) || root.requiresConfirmation === true
      || Boolean(postingNotice) || activeChannel.viewerCanPost === false || isSendPending || hasUnresolvedAttempt,
  )
  const messageActions = useChannelMessageActions(activeThreadId)

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || mentionInvite.prompt) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      closeThread()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [closeThread, mentionInvite.prompt])

  const threadMessages = useMemo(() => (root ? [root, ...replies] : []), [replies, root])
  const threadFeedItems = useMemo(() => buildFeedItems(threadMessages, i18n.language), [threadMessages, i18n.language])
  const liveness = useAgentLivenessHint({
    hasRespondingAgent,
    meUserId,
    messages: threadMessages,
    pendingMessages,
    surfaceKey: openRootMessageId ?? undefined,
  })
  const markReplySent = liveness.markSent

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
    && !postingNotice && activeChannel.viewerCanPost !== false
  const focusReplyComposer = useCallback(() => mentionRef.current?.focus(), [mentionRef])
  useArrivalComposerFocus(focusReplyComposer, replyCanPost)
  const roomAgents = useMemo(
    () => [...agentMap.values()].filter((agent) => agent.channelIds.includes(activeChannel.id)),
    [activeChannel.id, agentMap],
  )
  const steering = useFeedSteering({
    activeChannel,
    activeThreadId,
    agents: roomAgents,
    canPost: replyCanPost,
    currentUserId: meUserId,
    exchangeRootId: openRootMessageId ?? null,
    idlePlaceholder: t('thread.replyPlaceholder'),
    jumpHere: messageJump.jumpToMessage,
    messages: threadMessages,
    openThread: thread.openThread,
    pending: conversationPendingMessages,
    users: channelUsers,
  })
  const leaseAgents = useMemo(() => [...agentMap.values()], [agentMap])
  const executorLeaseIndicator = activeThreadId && openRootMessageId ? (
    <ExecutorLeaseIndicator agents={leaseAgents} rootMessageId={openRootMessageId} threadId={activeThreadId} />
  ) : null

  return (
    <>
      <SidePanelShell
        ariaLabel={root?.requiresConfirmation ? t('overhaul.announcement') : t('overhaul.thread')}
        containerProps={replyDrop.dropHandlers}
        fill={Boolean(activeChannel.dashboardId)}
        isClosing={isClosing}
        onClose={closeThread}
        panelWidth={panelWidth}
        persistPanelWidth={persistPanelWidth}
        resizePanel={resizePanel}
        resizePanelWithKeyboard={resizePanelWithKeyboard}
        viewportWidth={viewportWidth}
      >
        <ScreenHeader
          backLabel={commonT('threadPanel.backToChannel')}
          flowOwnsBack
          onBack={closeThread}
          role="panel"
          subtitle={channelLabel(activeChannel)}
          title={commonT(root?.requiresConfirmation ? 'threadPanel.announcement' : 'threadPanel.thread')}
        />

        {rootQuery.isLoading ? (
          <Skeleton className="p-5" label={t('thread.loading')} variant="feed" />
        ) : rootQuery.isError || !root ? (
          <div className="flex flex-col items-start gap-3 p-5">
            <p className="text-sm text-[color:var(--tx2)]">{t('thread.loadError')}</p>
            <Button className="h-8 px-3 text-xs" onClick={closeThread} variant="secondary">
              {t('thread.backToChannel')}
            </Button>
          </div>
        ) : (
          <>
            <ConversationScrollPane
              className="min-h-0 flex-1 overflow-y-auto"
              scroll={threadScroll}
              testId="thread-panel-replies"
            >
              {rootDeleted ? (
                <div className="mx-4 mt-3 rounded-lg border border-dashed border-[color:var(--sep)] px-3 py-2 text-xs text-[color:var(--tx3)]">
                  {t('thread.deletedRoot')}
                </div>
              ) : null}
              <ChannelMessageFeed
                {...feedActionProps(messageActions)}
                agentById={agentMap}
                agentMap={agentMap}
                channel={activeChannel}
                channelAdminOnlyPosting={activeChannel.adminOnlyPosting}
                channelId={activeChannel.id}
                channelUsers={channelUsers}
                feedItems={threadFeedItems}
                historyStatus={{
                  hasOlder: Boolean(repliesQuery.hasNextPage),
                  isLoadingOlder: repliesQuery.isFetchingNextPage,
                  olderLoadFailed: repliesQuery.isFetchNextPageError,
                  retryOlder: threadScroll.loadOlder,
                }}
                isExternalAgentConversation={isExternalAgentConversation}
                isPersonalAssistantConversation={isPersonalAssistantConversation}
                key={openRootMessageId}
                meAvatar={meAvatar}
                meDisplayName={meDisplayName}
                meUserId={meUserId}
                optimisticMessages={composer.optimisticMessages}
                pendingMessages={pendingMessages}
                personalAssistantPresences={activeChannel.personalAssistantPresences}
                readOnly={!replyCanPost}
                renderContent={renderContent}
                revealMessageId={messageJump.revealMessageId}
                showLivenessHint={liveness.visible}
                steering={steering.feed}
                thinkingSurface="thread"
                threadId={activeThreadId}
                token={token}
                viewerCanConfigureAnnouncements={activeChannel.viewerCanConfigureAnnouncements}
              />
            </ConversationScrollPane>

            {rootDeleted ? (
              <div className="flex-shrink-0 px-5 pb-[14px] text-xs text-[color:var(--tx3)]">
                {t('thread.deletedReply')}
              </div>
            ) : root.requiresConfirmation ? (
              <div className="flex-shrink-0 px-5 pb-[14px] text-xs text-[color:var(--tx3)]">
                {t('overhaul.confirmAnnouncement')}
              </div>
            ) : activeChannel.scope === 'clients' ? null : postingNotice ? postingNotice : activeChannel.viewerCanPost === false ? (
              <div className="flex-shrink-0 px-5 pb-[14px] text-xs text-[color:var(--tx3)]">
                {activeChannel.adminOnlyPosting ? t('overhaul.adminsReplyOnly') : t('overhaul.joinToReply')}
              </div>
            ) : (
              <>
                {activeThreadId && openRootMessageId ? (
                  <WaitingOnYou
                    channelId={activeChannel.id}
                    onJump={({ messageId }) => messageJump.jumpToMessage(messageId)}
                    rootMessageId={openRootMessageId}
                    threadId={activeThreadId}
                  />
                ) : null}
                <AlsoSendToChannel
                  checked={alsoSendToChannel}
                  className="flex-shrink-0"
                  disabled={isSendPending || hasUnresolvedAttempt}
                  label={t('thread.alsoSendTo', { channel: channelLabel(activeChannel) })}
                  onChange={setAlsoSendToChannel}
                />
                <ChannelComposer
                  {...composerCoreProps(composer)}
                  executorLeaseIndicator={executorLeaseIndicator}
                  mentionEntities={mentionEntities}
                  onConfirmSecretCapture={composer.confirmSecretCapture}
                  onDismissSecretCapture={composer.dismissSecretCapture}
                  onSubmitForm={(event) => {
                    threadScroll.pinToBottom()
                    markReplySent()
                    void composer.sendMessageSubmit(event)
                  }}
                  onSubmitText={(text, agentMentions) => {
                    threadScroll.pinToBottom()
                    markReplySent()
                    void composer.sendText(text, agentMentions)
                  }}
                  placeholder={steering.placeholder}
                  researchButton={researchButton}
                  secretCapture={composer.secretCapture}
                />
              </>
            )}
          </>
        )}

        <DropZoneOverlay active={replyDrop.isDragging} label={t('thread.dropFiles')} />
      </SidePanelShell>

      {messageActions.deleteConfirm}
      <ComposerOversizePasteDialog composer={composer} />
    </>
  )
}
