import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ChannelComposer } from '../../src/components/features/channels/ChannelComposer'
import { ChannelMessageFeed } from '../../src/components/features/channels/ChannelMessageFeed'
import { buildFeedItems } from '../../src/components/features/channels/channel-feed'
import { channelComposerDraftKey } from '../../src/components/features/channels/composer-draft'
import { ThoughtProcessDialog } from '../../src/components/features/channels/ThoughtProcessDialog'
import { ThreadReplyPanel } from '../../src/components/features/channels/thread-panel/ThreadReplyPanel'
import { useChannelComposer } from '../../src/components/features/channels/useChannelComposer'
import { useFeedSteering } from '../../src/components/features/channels/useFeedSteering'
import { useMessageJump } from '../../src/components/features/channels/useMessageJump'
import { useReplyThread } from '../../src/components/features/channels/useReplyThread'
import { useThreadMessages } from '../../src/facades/threads/hooks'
import {
  appendThinkingEntry, selectPendingForRoot, type PendingStreamMessage, type ThinkingEntry,
} from '../../src/facades/threads/thinking'
import { useStickToBottom } from '../../src/hooks/useStickToBottom'
import { useAuthSession } from '../../src/providers/AuthSessionProvider'
import { maxis, ME, RECEIPT_THINKING, RUN_MAIN, type FixtureCase } from './fixture-data'

declare global {
  interface Window {
    __steeringFixture?: {
      // A `stream.thinking.*` event for a live run.
      appendThinking: (runId: string, entry: ThinkingEntry) => void
      // `stream.done`: the bubble leaves; an open thought process keeps its record.
      endRun: (runId: string) => void
      // A realtime nudge: the feed and any open log read again.
      refresh: () => void
    }
  }
}

const noop = () => undefined
const agents = [maxis]
const agentMap = new Map([[maxis.id, maxis]])

/**
 * One conversation as the channel page composes it — the real feed, composer,
 * reply panel and steering hook over the real API client — with the runs it
 * shows driven the way the thread stream drives them.
 */
export const Conversation = ({ fixture, reopened }: { fixture: FixtureCase; reopened: boolean }) => {
  const { t, i18n } = useTranslation('channels')
  const { me, token } = useAuthSession()
  const queries = useQueryClient()
  const { channel, threadId, users } = fixture
  const [pending, setPending] = useState<PendingStreamMessage[]>(fixture.pending)
  const [recordOpen, setRecordOpen] = useState(reopened)

  useEffect(() => {
    window.__steeringFixture = {
      appendThinking: (runId, entry) => setPending((current) => current.map((run) => run.runId === runId
        ? { ...run, thinking: appendThinkingEntry(run.thinking, entry) } : run)),
      endRun: (runId) => setPending((current) => current.filter((run) => run.runId !== runId)),
      refresh: () => void queries.invalidateQueries(),
    }
  }, [queries])

  const thread = useReplyThread({ activeChannel: channel, agents: [...agents], channelUsers: users })
  const history = useThreadMessages(threadId)
  const messages = history.data
  const feedItems = useMemo(() => buildFeedItems(messages, i18n.language), [i18n.language, messages])
  const composer = useChannelComposer({
    activeChannel: channel, activeThreadId: threadId, currentUserId: ME, draftKey: channelComposerDraftKey(channel.id),
  })
  const scroll = useStickToBottom(threadId, true)
  const jump = useMessageJump({
    container: scroll.container,
    enabled: !thread.openRootMessageId,
    history: {
      failed: history.isFetchNextPageError, hasMore: Boolean(history.hasNextPage), isLoading: history.isFetching,
      itemCount: messages.length, loadMore: () => history.fetchNextPage(), pageCount: history.pageCount,
    },
    loaded: history.isSuccess,
    messages,
    releasePin: scroll.releasePin,
    scopeKey: threadId,
  })
  const steering = useFeedSteering({
    activeChannel: channel, activeThreadId: threadId, agents, canPost: true, currentUserId: ME,
    exchangeRootId: null, focusComposer: () => composer.mentionRef.current?.focus(),
    idlePlaceholder: channel.type === 'dm'
      ? t('channels.messageRecipient', { recipient: channel.label }) : t('channels.messageRoom', { channel: channel.label }),
    jumpHere: jump.jumpToMessage, messages, openThread: thread.openThread, pending, users,
  })
  const meName = me?.user.displayName ?? ''

  return (
    <div className="flex h-dvh min-h-0 bg-[var(--main)] text-[var(--tx)]">
      <section
        className="admin-chat-surface relative flex min-w-0 flex-1 flex-col"
        onClickCapture={thread.closeThreadFromConversation}
      >
        <header className="flex-shrink-0 border-b border-[var(--sep)] px-5 py-3">
          <h1 className="text-base font-semibold">{channel.type === 'dm' ? channel.label : `#${channel.label}`}</h1>
        </header>
        <div
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
          data-testid="channel-content-scroll"
          ref={scroll.containerRef}
        >
          <div ref={scroll.contentRef}>
            <ChannelMessageFeed
              agentById={agentMap} agentMap={agentMap} channelId={channel.id} channelUsers={users}
              editingContent="" editingMessageId={null} feedItems={feedItems} isPersonalAssistantConversation={false}
              meAvatar={{}} meDisplayName={meName} meUserId={ME} optimisticMessages={composer.optimisticMessages}
              pendingMessages={pending} renderContent={(text) => text} revealMessageId={jump.revealMessageId}
              steering={steering.feed} threadId={threadId} token={token} updatePending={false}
              onAddReaction={noop} onCancelEdit={noop} onChangeEditingContent={noop} onConfirmDelete={noop}
              onJumpToMessage={jump.jumpToMessage} onOpenThread={thread.openThread} onStartEdit={noop}
              onSubmitEdit={noop} resolveThreadParticipant={thread.resolveThreadParticipant}
            />
          </div>
        </div>
        {steering.threadLink}
        <ChannelComposer
          attachments={composer.attachments} hasUnresolvedAttempt={composer.hasUnresolvedAttempt}
          inviteErrors={composer.inviteErrors} invitingAgentId={composer.invitingAgentId}
          isSendPending={composer.isSendPending} mentionEntities={[]} mentionInvite={composer.mentionInvite}
          mentionRef={composer.mentionRef} message={composer.message} pendingAgentInvites={composer.pendingAgentInvites}
          placeholder={steering.placeholder} secretCapture={composer.secretCapture} sendError={composer.sendError}
          onChangeMessage={composer.setMessage} onConfirmSecretCapture={composer.confirmSecretCapture}
          onDismissPendingAgent={composer.dismissPendingAgent} onDismissSecretCapture={composer.dismissSecretCapture}
          onInsertAtSign={noop} onInsertEmoji={composer.insertEmoji} onInsertHashSign={noop}
          onInvitePendingAgent={noop} onOversizePaste={composer.setOversizePaste}
          onSubmitForm={(event) => {
            scroll.pinToBottom()
            void composer.sendMessageSubmit(event)
          }}
          onSubmitText={(text, mentions) => {
            scroll.pinToBottom()
            void composer.sendText(text, mentions)
          }}
        />
      </section>
      {thread.openRootMessageId ? (
        <ThreadReplyPanel
          activeChannel={channel} agentMap={agentMap} channelUsers={users} conversationPendingMessages={pending}
          hasRespondingAgent
          isExternalAgentConversation={false} isPersonalAssistantConversation={false}
          key={`${thread.activeThreadId}:${thread.openRootMessageId}`} meAvatar={{}} meDisplayName={meName}
          meUserId={ME} mentionEntities={[]} pendingMessages={selectPendingForRoot(pending, thread.openRootMessageId)}
          renderContent={(text) => text} thread={thread} token={token}
        />
      ) : null}
      {recordOpen ? (
        // The finished run's record, opened again after a reload.
        <ThoughtProcessDialog
          agent={{ id: maxis.id, name: maxis.name, role: 'Bookkeeper' }} agentName={maxis.name}
          entry={{ agentId: maxis.id, content: '', rootMessageId: null, runId: RUN_MAIN, thinking: RECEIPT_THINKING }}
          onClose={() => setRecordOpen(false)} onJumpToMessage={steering.feed.onJumpToMessage}
          sharedRoom={steering.feed.sharedRoom} streaming={false} threadId={threadId} token={token}
        />
      ) : null}
    </div>
  )
}
