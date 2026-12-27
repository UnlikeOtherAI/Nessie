import { useMemo, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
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
import {
  composerCoreProps, ComposerOversizePasteDialog, feedActionProps,
} from '../../components/features/channels/ConversationPane'
import { ThreadLoadError, threadLoadState } from '../../components/features/channels/thread-panel/ThreadLoadError'
import { useThreadReplyAccess } from '../../components/features/channels/thread-panel/useThreadReplyAccess'
import { workThreadComposer } from '../../components/features/channels/workspace/useThreadPosting'
import { WorkThreadReadOnlyNotice } from '../../components/features/ticket-work/WorkThreadReadOnlyNotice'
import { useTicketWorkThreadGate } from '../../facades/ticket-work/hooks'
import { useResearchComposerButton } from '../../components/features/deep-water/useResearchComposerButton'
import { mentionableUsers } from '../../components/features/channels/mention-invite'
import { useChannelMentions } from '../../components/features/channels/workspace/useChannelMentions'
import { useSeenInViewport } from '../../hooks/useSeenInViewport'
import { useOpenRoute } from '../../navigation/useOpenRoute'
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
  const { activity, channels } = props
  const navigate = useOpenRoute()
  const conversation = `/channels/${activity.channelId}/threads/${activity.threadId}`
  const replies = `${conversation}/replies/${activity.rootMessageId}`
  // The heading opens a named conversation. The divider always opens the
  // replies hidden by this card, even when the root is in a named conversation.
  const onOpen = () => void navigate(activity.threadTitle ? conversation : replies)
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

      {seen ? <ThreadInboxBody {...props} channel={channel} onOpenReplies={() => void navigate(replies)} />
        : <div aria-hidden className="h-72" />}
    </article>
  )
}

type InboxBodyProps = ThreadInboxCardProps & { channel: ChannelRecord | null; onOpenReplies: () => void }

const ThreadInboxBody = (props: InboxBodyProps) => {
  const { t } = useTranslation('channels')
  const { activity, channel } = props
  // A followed conversation can belong to a board the room member cannot edit.
  // A null answer means ordinary chat. A failed check never grants posting.
  const check = Boolean(channel && !channel.dashboardId && activity.threadId !== channel.defaultThreadId)
  const gate = useTicketWorkThreadGate(activity.threadId, check, activity.channelId)
  if (check && gate.isError) return <ThreadLoadError onRetry={() => void gate.refetch()} />
  if (check && (gate.data === undefined || gate.isPlaceholderData)) {
    return <Skeleton className="p-5" count={2} label={t('thread.loading')} variant="feed" />
  }
  return <InboxTranscript {...props} work={workThreadComposer(check ? gate.data : null)} />
}

const InboxTranscript = ({
  activity, agents, channels, currentUser, token, users, onOpenReplies, channel, work,
}: InboxBodyProps & { work: ReturnType<typeof workThreadComposer> }) => {
  const { t } = useTranslation('channels')
  const rootQuery = useThreadMessage(activity.threadId, activity.rootMessageId)
  const repliesQuery = useThreadReplies(activity.threadId, activity.rootMessageId)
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
  const load = threadLoadState(rootQuery, repliesQuery)
  const workNotice = work ? <WorkThreadReadOnlyNotice {...work} /> : null
  const access = useThreadReplyAccess(channel, rootQuery.data?.message ?? null, work?.readOnly ? workNotice : null)
  const canPost = access.canReply && !load.failed && !load.loading
  const composer = useChannelComposer({
    activeChannel: canPost ? channel : null,
    // The row's own thread, not the room's General one: an inbox card renders
    // one reply thread, and that thread may live in a conversation.
    activeThreadId: activity.threadId,
    currentUserId: currentUser.id,
    draftKey: replyComposerDraftKey(activity.rootMessageId),
    getSendExtras: alsoSendToChannel => ({ alsoSendToChannel, rootMessageId: activity.rootMessageId }),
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
  const agentMap = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const messageActions = useChannelMessageActions(
    canPost ? activity.threadId : undefined, activity.rootMessageId,
  )

  return (
    <>
      {load.loading ? (
        <Skeleton className="p-5" count={2} variant="feed" />
      ) : load.failed ? (
        <ThreadLoadError onRetry={load.retry} />
      ) : (
        <>
          <ChannelMessageFeed bounded follow={false} initialPosition="preserve"
            {...feedActionProps(messageActions)}
            readOnly={!access.canReply}
            channel={channel}
            channelAdminOnlyPosting={channel?.adminOnlyPosting}
            viewerCanConfigureAnnouncements={channel?.viewerCanConfigureAnnouncements}
            threadId={activity.threadId}
            channelId={activity.channelId}
            agentById={agentMap}
            agentMap={agentMap}
            channelUsers={channelUsers}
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
          />
          {inboxMessages.hiddenReplyCount > 0 ? (
            <button
              aria-label={t('threadInbox.openEarlierReplies', { count: inboxMessages.hiddenReplyCount })}
              className="group flex w-full items-center gap-3 px-5 py-3 text-[color:var(--tx3)] outline-none transition-colors hover:text-[color:var(--lnk)] focus-visible:rounded focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              onClick={onOpenReplies}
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
            {...feedActionProps(messageActions)}
            readOnly={!access.canReply}
            channel={channel}
            channelAdminOnlyPosting={channel?.adminOnlyPosting}
            viewerCanConfigureAnnouncements={channel?.viewerCanConfigureAnnouncements}
            threadId={activity.threadId}
            channelId={activity.channelId}
            agentById={agentMap}
            agentMap={agentMap}
            channelUsers={channelUsers}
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
          />
          {!access.canReply ? access.notice : (
            <>
              {workNotice}
              <AlsoSendToChannel
                checked={composer.alsoSendToChannel}
                disabled={composer.isSendPending || composer.hasUnresolvedAttempt}
                label={t('threadInbox.alsoSendTo', { channel: channelContextLabel(channel ?? undefined, activity.channelLabel) })}
                onChange={composer.setAlsoSendToChannel}
              />
              <ChannelComposer
                {...composerCoreProps(composer)}
                mentionEntities={mentionEntities}
                placeholder={t('thread.replyPlaceholder')}
                onDismissSecretCapture={composer.dismissSecretCapture}
                onConfirmSecretCapture={composer.confirmSecretCapture}
                onSubmitForm={(event) => void composer.sendMessageSubmit(event)}
                onSubmitText={(text, agentMentions) => void composer.sendText(text, agentMentions)}
                researchButton={researchButton}
                secretCapture={composer.secretCapture}
              />
            </>
          )}
        </>
      )}

      {messageActions.deleteConfirm}
      <ComposerOversizePasteDialog composer={composer} />
    </>
  )
}
