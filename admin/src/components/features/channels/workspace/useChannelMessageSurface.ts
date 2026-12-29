import { useEffect, useMemo, type Dispatch, type SetStateAction } from 'react'
import type { Location } from 'react-router-dom'

import type {
  AgentRecord,
  ChannelRecord,
  UserRecord,
} from '../../../../lib/api-client'
import { useJoinChannel } from '../../../../facades/channels/hooks'
import { useSyncExternalAgentChannel } from '../../../../facades/integrations/hooks'
import { useShareRestrictedMessage } from '../../../../facades/messages/hooks'
import { useThreadMessages, useThreadStream } from '../../../../facades/threads/hooks'
import { selectPendingForRoot } from '../../../../facades/threads/thinking'
import { useFileDrop } from '../../../../hooks/useFileDrop'
import { useStickToBottom } from '../../../../hooks/useStickToBottom'
import { useArrivalComposerFocus } from '../thread-panel/useArrivalComposerFocus'
import { readMenuRootHold } from '../../../../navigation/menu-return'
import {
  type ChannelAgentParticipant,
  type MessageUserIdentity,
} from '../channel-participants'
import { buildFeedItems } from '../channel-feed'
import { channelRoomControls } from '../channel-room-controls'
import { channelComposerDraftKey } from '../composer-draft'
import { useComposerPolicy } from '../composer-policy'
import { useAgentLivenessHint } from '../useAgentLivenessHint'
import { useChannelComposer } from '../useChannelComposer'
import { useChannelMessageActions } from '../useChannelMessageActions'
import { useReplyThread } from '../useReplyThread'
import { isConversationReadReady } from './thread-read-marker'
import { useThreadReadMarker } from './useThreadReadMarker'
import { useReportChannelPushSurface } from './useReportChannelPushSurface'
import { useChannelMentions } from './useChannelMentions'
import { useChannelMessageSearch } from './useChannelMessageSearch'
import { useMessageJump } from '../useMessageJump'
import { useExecutorRunLauncher } from './useExecutorRunLauncher'
import { useKelpieComposer } from '../../kelpie/useKelpieComposer'
import type { AgentSessionHomeState } from './useAgentSessionHome'

type ChannelMessageSurfaceInput = {
  postingReady: boolean
  wireframeContext?: import('@nessie/schemas').WireframeAuthoringContext
  activeChannel: ChannelRecord | null
  activeThreadId: string | undefined
  agents: AgentRecord[]
  boundAgents: AgentRecord[]
  channelId: string | undefined
  channels: ChannelRecord[]
  channelUsers: UserRecord[]
  currentUserId: string | undefined
  // Every active person the composer may @mention (`useChannelParticipants`).
  mentionUsers: UserRecord[]
  inConversation: boolean
  isComposeRoute: boolean
  isExternalAgentActiveChannel: boolean
  isGlobalAgentActiveChannel: boolean
  isPersonalAssistantConversation: boolean
  location: Location
  phoneLayout: boolean
  redirect: (to: string) => void
  routeTool: 'browser' | 'conversations' | null
  searchParams: URLSearchParams
  /** Ends a rename of the conversation's title that was not finished. */
  cancelConversationRename: () => void
  /**
   * Set on an agent DM's home: the composer's message is the first of a
   * conversation that does not exist yet, so its send opens one and its draft
   * is the home's own.
   */
  firstMessage: Pick<AgentSessionHomeState, 'deliver' | 'draftKey'> | null
  setSelectedMessageAgent: Dispatch<SetStateAction<ChannelAgentParticipant | null>>
  setSelectedMessageUser: Dispatch<SetStateAction<MessageUserIdentity | null>>
  threadId: string | undefined
  visibleActiveTab: string
}

/**
 * Owns the room's message, reply, feed, and run controls. Keeping this state
 * machine together lets the page remain the route/data composition boundary.
 */
export const useChannelMessageSurface = ({
  postingReady,
  wireframeContext,
  activeChannel,
  activeThreadId,
  agents,
  boundAgents,
  channelId,
  channels,
  channelUsers,
  currentUserId,
  inConversation,
  isComposeRoute,
  isExternalAgentActiveChannel,
  isGlobalAgentActiveChannel,
  isPersonalAssistantConversation,
  location,
  mentionUsers,
  phoneLayout,
  redirect,
  routeTool,
  searchParams,
  cancelConversationRename,
  firstMessage,
  setSelectedMessageAgent,
  setSelectedMessageUser,
  threadId,
  visibleActiveTab,
}: ChannelMessageSurfaceInput) => {
  const messagesQuery = useThreadMessages(activeThreadId)
  const {
    data: threadMessages = [],
    fetchNextPage: fetchOlderThreadMessages,
    hasNextPage: hasOlderThreadMessages,
    isFetchNextPageError: olderThreadMessagesFailed,
    isFetchingNextPage: isLoadingOlderThreadMessages,
    isPlaceholderData: threadMessagesArePlaceholder,
    pageCount: threadMessagePageCount,
  } = messagesQuery
  const { documentSessions, documentStore, pendingMessages } = useThreadStream(activeThreadId)
  const { mentionEntities, renderContent } = useChannelMentions({
    activeChannel,
    agents,
    channels,
    mentionUsers,
    personalAssistantPresences: activeChannel?.personalAssistantPresences,
  })
  const replyThread = useReplyThread({ activeChannel, agents, channelUsers, scopedThreadId: activeThreadId })
  const browserThreadId = (routeTool === 'browser' ? searchParams.get('threadId') : null)
    ?? replyThread.activeThreadId
    ?? activeThreadId
  const visibleConversationMessages = useMemo(() => {
    if (!replyThread.openRootMessageId) return threadMessages
    const root = replyThread.rootQuery.data?.message
    return root ? [root, ...(replyThread.repliesQuery.data ?? [])] : []
  }, [replyThread.openRootMessageId, replyThread.repliesQuery.data, replyThread.rootQuery.data, threadMessages])
  const conversationReadReady = isConversationReadReady({
    isReplyConversation: Boolean(replyThread.openRootMessageId),
    messagesArePlaceholder: replyThread.openRootMessageId
      ? replyThread.repliesQuery.isPlaceholderData || replyThread.rootQuery.isPlaceholderData
      : threadMessagesArePlaceholder,
    repliesLoaded: replyThread.repliesQuery.isSuccess,
    rootLoaded: replyThread.rootQuery.isSuccess,
  })
  useThreadReadMarker(
    replyThread.activeThreadId,
    visibleConversationMessages,
    visibleActiveTab === 'messages' && conversationReadReady,
    replyThread.openRootMessageId ?? undefined,
  )
  useReportChannelPushSurface({
    activeChannel,
    activeThreadId: replyThread.activeThreadId,
    location,
    openRootMessageId: replyThread.openRootMessageId,
    visibleActiveTab,
  })

  const kelpieComposer = useKelpieComposer(activeThreadId)
  const room = channelRoomControls({ activeChannel, isPersonalAssistantConversation })
  const canPostToThread = room.canPost && postingReady && !firstMessage && Boolean(activeThreadId)
  const composer = useChannelComposer({
    activeChannel: canPostToThread || firstMessage ? activeChannel : null,
    activeThreadId,
    currentUserId,
    draftKey: firstMessage
      ? firstMessage.draftKey : channelComposerDraftKey(inConversation ? threadId : activeChannel?.id),
    ...(firstMessage ? { deliver: firstMessage.deliver } : {}),
    getSendExtras: () => ({ ...kelpieComposer.getSendExtras(), ...(wireframeContext ? { wireframeContext } : {}) }),
    loadedMessages: threadMessagesArePlaceholder ? undefined : threadMessages,
  })
  const { onWorking, takeFiles } = useComposerPolicy()
  const agentWorking = pendingMessages.length > 0
  useEffect(() => {
    onWorking?.(agentWorking)
    return () => onWorking?.(false)
  }, [agentWorking, onWorking])
  const chatDrop = useFileDrop(
    takeFiles ?? composer.attachments.addFiles,
    composer.isSendPending || composer.hasUnresolvedAttempt || Boolean(wireframeContext && !takeFiles),
  )
  const messageActions = useChannelMessageActions(canPostToThread && visibleActiveTab === 'messages' ? activeThreadId : undefined)
  const cancelEdit = messageActions.cancelEdit
  const shareRestricted = useShareRestrictedMessage(activeThreadId)
  const feedScroll = useStickToBottom(
    `${activeThreadId ?? activeChannel?.id ?? ''}:${visibleActiveTab}`,
    visibleActiveTab === 'messages',
    {
      failed: olderThreadMessagesFailed,
      hasMore: visibleActiveTab === 'messages' && Boolean(hasOlderThreadMessages),
      isLoading: isLoadingOlderThreadMessages,
      itemCount: threadMessages.length,
      loadMore: () => fetchOlderThreadMessages({ cancelRefetch: false }),
      pageCount: threadMessagePageCount,
    },
  )
  const visibleThreadId = visibleActiveTab === 'messages' && !firstMessage && !replyThread.openRootMessageId
    ? activeThreadId : undefined
  const messageJump = useMessageJump({
    container: feedScroll.container,
    enabled: Boolean(visibleThreadId),
    loaded: threadMessagePageCount > 0 && !threadMessagesArePlaceholder,
    messages: threadMessages,
    scopeKey: activeThreadId ?? '',
    releasePin: feedScroll.releasePin,
    history: {
      failed: olderThreadMessagesFailed,
      hasMore: Boolean(hasOlderThreadMessages),
      isLoading: messagesQuery.isFetching,
      itemCount: threadMessages.length,
      loadMore: () => fetchOlderThreadMessages({ cancelRefetch: false, throwOnError: true }),
      pageCount: threadMessagePageCount,
    },
  })
  const search = useChannelMessageSearch(activeChannel, visibleThreadId, messageJump)
  const resetSearch = search.resetSearch
  const joinChannel = useJoinChannel()

  useEffect(() => {
    cancelEdit()
    resetSearch()
    cancelConversationRename()
    setSelectedMessageUser(null)
    setSelectedMessageAgent(null)
  }, [
    activeChannel?.id,
    activeThreadId,
    cancelEdit,
    resetSearch,
    cancelConversationRename,
    setSelectedMessageAgent,
    setSelectedMessageUser,
  ])

  useArrivalComposerFocus(() => composer.mentionRef.current?.focus(),
    Boolean(activeThreadId && postingReady && !replyThread.openRootMessageId && visibleActiveTab === 'messages'))

  const { mutate: syncExternalAgentMutate } = useSyncExternalAgentChannel()
  const activeChannelId = activeChannel?.id
  const activeChannelThreadId = activeChannel?.defaultThreadId
  useEffect(() => {
    if (isExternalAgentActiveChannel && activeChannelId) {
      syncExternalAgentMutate({
        channelId: activeChannelId,
        threadId: activeChannelThreadId ?? undefined,
      })
    }
  }, [activeChannelId, activeChannelThreadId, isExternalAgentActiveChannel, syncExternalAgentMutate])

  useEffect(() => {
    if (!phoneLayout && !isComposeRoute && !channelId && activeChannel
      && !readMenuRootHold(location.state)) {
      redirect(`/channels/${activeChannel.id}`)
    }
  }, [activeChannel, channelId, isComposeRoute, location.state, phoneLayout, redirect])

  const hasRespondingAgent = boundAgents.length > 0
    || (activeChannel?.personalAssistantPresences?.length ?? 0) > 0
    || isPersonalAssistantConversation
    || isExternalAgentActiveChannel
    || isGlobalAgentActiveChannel
  const channelLiveness = useAgentLivenessHint({
    hasRespondingAgent,
    meUserId: currentUserId ?? '',
    messages: threadMessages,
    pendingMessages,
    surfaceKey: activeThreadId,
  })
  const executorLauncher = useExecutorRunLauncher({
    agents: !isPersonalAssistantConversation && !isExternalAgentActiveChannel ? boundAgents : [],
    message: composer.message,
    repository: activeChannel && channelId && activeChannelId === channelId && activeThreadId === activeChannelThreadId
      && searchParams.has('repositorySetup') ? {
        channel: activeChannel,
        agentId: searchParams.get('repositorySetup')!,
        dismiss: () => redirect(location.pathname),
        reply: replyThread.openThread,
      } : undefined,
    onLaunched: () => {
      composer.setMessage('')
      feedScroll.pinToBottom()
      channelLiveness.markSent()
    },
    projectId: activeChannel?.projectId ?? undefined,
    threadId: activeThreadId,
  })

  return {
    browserThreadId,
    canPostToThread,
    channelLiveness,
    chatDrop,
    composer,
    documentSessions,
    documentStore,
    executorLauncher,
    kelpieComposer,
    feedItems: buildFeedItems(threadMessages),
    feedScroll,
    fetchOlderThreadMessages,
    hasRespondingAgent,
    history: {
      hasOlder: Boolean(hasOlderThreadMessages),
      isLoadingOlder: isLoadingOlderThreadMessages,
      olderLoadFailed: olderThreadMessagesFailed,
      retryOlder: feedScroll.loadOlder,
    },
    joinChannel,
    messageActions,
    mentionEntities,
    messagesQuery,
    pendingMessages,
    renderContent,
    replyThread,
    search,
    shareRestricted,
    threadMessagePageCount,
    threadMessages,
    threadPendingMessages: selectPendingForRoot(pendingMessages, replyThread.openRootMessageId),
  }
}
