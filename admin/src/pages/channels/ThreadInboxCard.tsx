import { useCallback, useMemo, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import type {
  AgentRecord,
  ChannelRecord,
  UserRecord,
} from '../../lib/api-client'
import { useContextAction } from '../../components/overlays/useContextAction'
import { Skeleton } from '../../components/primitives/Skeleton'
import {
  useMarkThreadRead,
  useThreadMessage,
  useThreadReplies,
} from '../../facades/threads/hooks'
import type { ThreadActivity } from '../../facades/threads/activity-hooks'
import { replyComposerDraftKey } from '../../components/features/channels/composer-draft'
import { useChannelComposer } from '../../components/features/channels/useChannelComposer'
import { AlsoSendToChannel } from '../../components/features/channels/AlsoSendToChannel'
import { ChannelComposer } from '../../components/features/channels/ChannelComposer'
import { ChannelMessageFeed } from '../../components/features/channels/ChannelMessageFeed'
import { buildFeedItems } from '../../components/features/channels/channel-feed'
import { useChannelMessageActions } from '../../components/features/channels/useChannelMessageActions'
import { OversizePasteDialog } from '../../components/shared/OversizePasteDialog'
import { useResearchComposerButton } from '../../components/features/deep-water/useResearchComposerButton'
import { mentionableUsers } from '../../components/features/channels/mention-invite'
import { useChannelMentions } from '../../components/features/channels/workspace/useChannelMentions'
import { useSeenInViewport } from '../../hooks/useSeenInViewport'
import { splitThreadInboxMessages } from './thread-inbox-presentation'

type ThreadInboxCardProps = {
  activity: ThreadActivity
  agents: AgentRecord[]
  channels: ChannelRecord[]
  currentUser: {
    avatarAttachmentId?: string | null
    avatarUrl?: string | null
    displayName: string
    id: string
  }
  token: string | null
  users: UserRecord[]
  onOpen: () => void
}

const channelContextLabel = (channel: ChannelRecord | undefined, fallback: string) =>
  channel?.type === 'dm' ? channel.label : `#${fallback}`

// The inbox mirrors Slack's conversation-card shape, but uses the shared
// message feed and composer. That keeps reply-thread permissions, reactions,
// attachments and rich text identical to their channel counterparts.
export const ThreadInboxCard = ({
  first,
  listViewport,
  ...props
}: ThreadInboxCardProps & { first: boolean; listViewport: RefObject<HTMLDivElement | null> }) => {
  const { activity, channels, onOpen } = props
  const { t } = useTranslation('channels')
  const channel = channels.find((entry) => entry.id === activity.channelId) ?? null
  // The first conversation can fetch immediately. Keep every heading and action
  // available, and never unmount a composer once its card has been reached.
  const [card, seen, reveal] = useSeenInViewport<HTMLElement>({
    initiallySeen: first, root: listViewport, rootMargin: '300px 0px',
  })
  const markRead = useMarkThreadRead(activity.threadId)
  const markCardRead = () => markRead.mutate({
    lastReadMessageId: activity.latestReply.id,
    rootMessageId: activity.rootMessageId,
    threadId: activity.threadId,
  })
  const context = useContextAction(activity.threadTitle ?? activity.channelLabel, {
    disabled: !activity.unread || markRead.isPending,
    icon: 'check',
    id: 'mark-read',
    label: t('threadInbox.markRead'),
    onPress: markCardRead,
  })

  return (
    <article ref={card} onFocusCapture={seen ? undefined : reveal}
      className={[
        'overflow-hidden rounded-xl border bg-[color:var(--surface)] shadow-sm',
        activity.unread
          ? 'border-l-4 border-l-[color:var(--accent)] border-[color:var(--border-strong)]'
          : 'border-[color:var(--border-strong)]',
      ].join(' ')}
    >
      <div className="flex items-start justify-between gap-3 border-b border-[color:var(--sep)] px-5 py-3">
        <button
          {...context.gestures}
          className="min-w-0 text-left outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          onClick={onOpen}
          type="button"
        >
          {activity.threadTitle ? (
            <div className="font-semibold text-[color:var(--tx)]">
              {activity.threadTitle}
            </div>
          ) : null}
          {/*
            A conversation names itself, and the room it lives in drops to the
            line beneath — the same order the conversation header uses, so the
            inbox and the thread agree about what this thing is called.
          */}
          <div
            className={activity.threadTitle
              ? 'mt-0.5 text-xs text-[color:var(--tx2)]'
              : 'font-semibold text-[color:var(--tx)]'}
          >
            {channelContextLabel(channel ?? undefined, activity.channelLabel)}
          </div>
          <div className="mt-0.5 text-xs text-[color:var(--tx3)]">
            {t('threadInbox.replyCount', { count: activity.replyCount })}
            {activity.unread ? ` · ${t('threadInbox.newActivity')}` : ''}
          </div>
        </button>
        {context.menu}
        <div className="flex flex-shrink-0 items-center gap-2">
          {activity.unread ? (
            <button
              className="admin-button admin-button-primary"
              disabled={markRead.isPending}
              onClick={markCardRead}
              type="button"
            >
              {markRead.isPending ? t('threadInbox.markingRead') : t('threadInbox.markRead')}
            </button>
          ) : null}
          <button
            className="admin-button admin-button-secondary"
            onClick={onOpen}
            type="button"
          >
            {t('threadInbox.openThread')}
          </button>
        </div>
      </div>

      {seen ? <ThreadInboxBody {...props} channel={channel} /> : <div aria-hidden className="h-72" />}
    </article>
  )
}

const ThreadInboxBody = ({
  activity, agents, channels, currentUser, token, users, onOpen, channel,
}: ThreadInboxCardProps & { channel: ChannelRecord | null }) => {
  const { t } = useTranslation('channels')
  const rootQuery = useThreadMessage(activity.threadId, activity.rootMessageId)
  const repliesQuery = useThreadReplies(activity.threadId, activity.rootMessageId)
  const [alsoSendToChannel, setAlsoSendToChannel] = useState(false)
  const channelUsers = useMemo(
    () => users.filter((user) => user.channelIds.includes(activity.channelId)),
    [activity.channelId, users],
  )
  const mentionUsers = useMemo(() => mentionableUsers(users), [users])
  const { mentionEntities, renderContent } = useChannelMentions({
    activeChannel: channel,
    agents,
    channels,
    mentionUsers,
  })
  const inboxMessages = useMemo(
    () => splitThreadInboxMessages(
      rootQuery.data?.message,
      repliesQuery.data ?? [],
      activity.replyCount,
    ),
    [activity.replyCount, repliesQuery.data, rootQuery.data],
  )
  const getSendExtras = useCallback(
    () => ({ alsoSendToChannel, rootMessageId: activity.rootMessageId }),
    [activity.rootMessageId, alsoSendToChannel],
  )
  const composer = useChannelComposer({
    activeChannel: channel,
    // The row's own thread, not the room's General one: an inbox card renders
    // one reply thread, and that thread may live in a conversation.
    activeThreadId: activity.threadId,
    currentUserId: currentUser.id,
    draftKey: replyComposerDraftKey(activity.rootMessageId),
    getSendExtras,
    loadedMessages: repliesQuery.isPlaceholderData ? undefined : repliesQuery.data,
  })
  // Research started from this card's composer comes back under its reply thread.
  const researchButton = useResearchComposerButton(composer.message, {
    origin: {
      channelId: activity.channelId,
      kind: 'thread',
      rootMessageId: activity.rootMessageId,
      threadId: activity.threadId,
    },
  })
  const messageActions = useChannelMessageActions(activity.threadId)
  const agentMap = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const isLoading = rootQuery.isLoading || repliesQuery.isLoading
  const hasFailed = rootQuery.isError || repliesQuery.isError

  return (
    <>
      {isLoading ? (
        <Skeleton className="p-5" count={2} variant="feed" />
      ) : null}
      {hasFailed ? (
        <div className="p-5 text-sm text-[color:var(--danger-text)]">
          {t('threadInbox.loadError')}
        </div>
      ) : null}
      {!isLoading && !hasFailed ? (
        <>
          <ChannelMessageFeed bounded follow={false} initialPosition="preserve"
            readOnly={channel?.viewerCanPost === false}
            channelId={activity.channelId}
            agentById={agentMap}
            agentMap={agentMap}
            channelUsers={channelUsers}
            editingContent={messageActions.editingContent}
            editingMessageId={messageActions.editingMessageId}
            feedItems={buildFeedItems(inboxMessages.root)}
            isPersonalAssistantConversation={false}
            meAvatar={{
              avatarAttachmentId: currentUser.avatarAttachmentId ?? undefined,
              avatarUrl: currentUser.avatarUrl ?? undefined,
            }}
            meDisplayName={currentUser.displayName}
            meUserId={currentUser.id}
            optimisticMessages={[]}
            pendingMessages={[]}
            renderContent={renderContent}
            token={token}
            updatePending={messageActions.updatePending}
            onAddReaction={messageActions.addReaction}
            onCancelEdit={messageActions.cancelEdit}
            onChangeEditingContent={messageActions.changeEditingContent}
            onConfirmDelete={messageActions.confirmDelete}
            onStartEdit={messageActions.startEdit}
            onSubmitEdit={(messageId) => void messageActions.submitEdit(messageId)}
          />
          {inboxMessages.hiddenReplyCount > 0 ? (
            <button
              aria-label={t('threadInbox.openEarlierReplies', { count: inboxMessages.hiddenReplyCount })}
              className="group flex w-full items-center gap-3 px-5 py-3 text-[color:var(--tx3)] outline-none transition-colors hover:text-[color:var(--lnk)] focus-visible:rounded focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              onClick={onOpen}
              type="button"
            >
              <span aria-hidden="true" className="h-px flex-1 bg-[color:var(--sep)]" />
              <span className="flex items-center gap-2 text-xs font-semibold">
                <svg
                  aria-hidden="true"
                  className="h-3 w-6"
                  fill="none"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="1.75"
                  viewBox="0 0 24 12"
                >
                  <path d="m1 2 4 8 4-8 4 8 4-8 4 8" />
                </svg>
                {t('threadInbox.earlierReplies', { count: inboxMessages.hiddenReplyCount })}
              </span>
              <span aria-hidden="true" className="h-px flex-1 bg-[color:var(--sep)]" />
            </button>
          ) : null}
          <ChannelMessageFeed bounded follow={false} initialPosition="preserve"
            readOnly={channel?.viewerCanPost === false}
            channelId={activity.channelId}
            agentById={agentMap}
            agentMap={agentMap}
            channelUsers={channelUsers}
            editingContent={messageActions.editingContent}
            editingMessageId={messageActions.editingMessageId}
            feedItems={buildFeedItems(inboxMessages.recentReplies)}
            isPersonalAssistantConversation={false}
            meAvatar={{
              avatarAttachmentId: currentUser.avatarAttachmentId ?? undefined,
              avatarUrl: currentUser.avatarUrl ?? undefined,
            }}
            meDisplayName={currentUser.displayName}
            meUserId={currentUser.id}
            optimisticMessages={composer.optimisticMessages}
            pendingMessages={[]}
            renderContent={renderContent}
            token={token}
            updatePending={messageActions.updatePending}
            onAddReaction={messageActions.addReaction}
            onCancelEdit={messageActions.cancelEdit}
            onChangeEditingContent={messageActions.changeEditingContent}
            onConfirmDelete={messageActions.confirmDelete}
            onStartEdit={messageActions.startEdit}
            onSubmitEdit={(messageId) => void messageActions.submitEdit(messageId)}
          />
          <AlsoSendToChannel
            checked={alsoSendToChannel}
            disabled={composer.isSendPending || composer.hasUnresolvedAttempt}
            label={t('threadInbox.alsoSendTo', { channel: channelContextLabel(channel ?? undefined, activity.channelLabel) })}
            onChange={setAlsoSendToChannel}
          />
          {channel?.viewerCanPost !== false ? <ChannelComposer
            attachments={composer.attachments}
            inviteErrors={composer.inviteErrors}
            invitingAgentId={composer.invitingAgentId}
            isSendPending={composer.isSendPending}
            hasUnresolvedAttempt={composer.hasUnresolvedAttempt}
            sendError={composer.sendError}
            mentionEntities={mentionEntities}
            mentionRef={composer.mentionRef}
            message={composer.message}
            pendingAgentInvites={composer.pendingAgentInvites}
            placeholder={t('thread.replyPlaceholder')}
            onChangeMessage={composer.setMessage}
            onDismissPendingAgent={composer.dismissPendingAgent}
            onDismissSecretCapture={composer.dismissSecretCapture}
            mentionInvite={composer.mentionInvite}
            onInsertAtSign={() => composer.mentionRef.current?.insertAtSign()}
            onInsertEmoji={composer.insertEmoji}
            onInsertHashSign={() => composer.mentionRef.current?.insertHashSign()}
            onInvitePendingAgent={(agentId) => void composer.invitePendingAgent(agentId)}
            onConfirmSecretCapture={composer.confirmSecretCapture}
            onOversizePaste={composer.setOversizePaste}
            onSubmitForm={(event) => void composer.sendMessageSubmit(event)}
            onSubmitText={(text, agentMentions) => void composer.sendText(text, agentMentions)}
            researchButton={researchButton}
            secretCapture={composer.secretCapture}
          /> : null}
        </>
      ) : null}

      <OversizePasteDialog
        limit={CHAT_MESSAGE_MAX_CHARS}
        open={composer.oversizePaste !== null}
        pastedText={composer.oversizePaste ?? ''}
        onCancel={() => composer.setOversizePaste(null)}
        onInsertTrimmed={(trimmed) => {
          composer.setOversizePaste(null)
          composer.mentionRef.current?.insertText(trimmed)
        }}
        onSendAsFile={composer.sendAsFile}
      />
    </>
  )
}
