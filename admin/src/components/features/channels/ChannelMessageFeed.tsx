import { Fragment, useCallback, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentCardMessageMetadataSchema } from '@nessie/schemas'
import type {
  AgentRecord, ChannelRecord,
  PersonalAssistantPresenceParticipant,
  UserRecord,
} from '../../../lib/api-client'
import {
  emptyDocumentStore,
  type DocumentStreamStore,
} from '../../../facades/threads/document-stream-store'
import type { DocumentStreamEntry } from '../../../facades/threads/document-stream-entries'
import {
  groupPendingByRoot,
  type PendingStreamMessage,
} from '../../../facades/threads/thinking'
import { usePresenceLookup } from '../../../providers/PresenceProvider'
import { useAgentIdentityLookup } from '../../../providers/AgentIdentityProvider'
import { isNessieSupportChannel } from '../../../facades/personal-assistant/channel-kinds'
import type { AgentAvatarSource } from '../../shared/AgentAvatar'
import { useFamilyAssistantName } from '../../shared/assistant-name'
import type { AvatarSources } from '../../shared/UserAvatar'
import { ChannelMessageRow } from './ChannelMessageRow'
import type { DisclosureDuration } from './RestrictedMessageCard'
import type { MessageDeleteConsequence } from './message-delete'
import { OptimisticMessageRow } from './ChannelTransientMessageRows'
import { ChannelLiveStreamTail } from './ChannelLiveStreamTail'
import { AgentLivenessHint } from './AgentLivenessHint'
import { ThinkingBubble } from './ThinkingBubble'
import { useAttachmentViewer } from '../../shared/AttachmentViewer'
import { useDocumentStreamDialog } from './useDocumentStreamDialog'
import { useThoughtProcessDialog } from './useThoughtProcessDialog'
import type { FeedSteering } from './feed-steering'
import { type FeedItem, type OptimisticMessage } from './channel-feed'
import { type ChannelAgentParticipant, type MessageUserIdentity } from './channel-participants'
import type { ThreadParticipant } from './thread-panel/thread-replies'
import {
  indexPersonalAssistantPresences,
  personalAssistantPresenceKey,
} from './personal-assistant-presence'
import { useResolveReactorName } from './useResolveReactorName'
import { useCollapsedFeedDates } from './useCollapsedFeedDates'

import { useFeedMessageMenu } from './useFeedMessageMenu'
import { FeedConversationContext } from './feed-conversation'
import { buildFeedMessageRefs, FeedMessageRefsContext } from './feed-message-refs'
import { useFeedDateFocus } from './useFeedDateFocus'
import { FeedDateDivider } from './FeedDateDivider'
import { VirtualTranscript } from '../../primitives/VirtualTranscript'
import { Skeleton } from '../../primitives/Skeleton'
import { QueryState } from '../../shared/QueryState'
import { TicketWorkEventRow, ticketWorkEventOf } from '../ticket-work/TicketWorkEventRow'
import { ChannelAccessNotice } from './PrivateChannelAccess'

// Stable identity so a feed without a document facade never re-runs the
// dialog's effects on a fresh array.
const EMPTY_DOCUMENT_SESSIONS: DocumentStreamEntry[] = []

export type MessageHistoryStatus = {
  initialQuery?: { isLoading: boolean; isError: boolean; refetch: () => unknown }
  hasOlder: boolean
  isLoadingOlder: boolean
  olderLoadFailed: boolean
  retryOlder: () => void
}

// Tombstone for a deleted message that still has replies below it: a small
// light-dashed bubble in place of the original row (no avatar/name).
const DeletedBubble = () => {
  const { t } = useTranslation('channels')
  return (
  <div className="py-0.5 pl-12 pr-5">
    <span className="admin-deleted-bubble">{t('messageFeed.deleted')}</span>
  </div>
  )
}

interface ChannelMessageFeedProps {
  follow?: boolean
  bounded?: boolean
  initialPosition?: 'start' | 'end' | 'preserve'
  scopeKey?: string
  /** A historical reader can inspect this message without acting on its resources. */
  projectedReceipt?: boolean
  readOnly?: boolean
  authorIdentities?: ReadonlyMap<string, AgentAvatarSource>
  canGrantChannelAccess?: boolean
  channelAdminOnlyPosting?: boolean
  viewerCanConfigureAnnouncements?: boolean
  /**
   * The conversation this feed shows, for the cards that act on their own
   * message's place (`feed-conversation.ts`); null while there is none yet.
   */
  channel?: ChannelRecord | null
  channelId: string | null
  // Documents an agent is writing into this conversation (`useThreadStream`).
  // Optional: the read-only info drawers render a feed with no live surface, so
  // they pass nothing and get no popup.
  documentSessions?: DocumentStreamEntry[]
  documentStore?: DocumentStreamStore
  feedItems: FeedItem[]
  historyStatus?: MessageHistoryStatus
  optimisticMessages: OptimisticMessage[]
  pendingMessages: PendingStreamMessage[]
  agentMap: Map<string, AgentRecord>
  agentById: Map<string, AgentRecord>
  meDisplayName: string
  meUserId: string
  // Avatar sources for the signed-in user — used for optimistic (not-yet-saved)
  // messages, which have no server-side author payload yet.
  meAvatar: AvatarSources
  // Channel members, when the host has them — lets the "who reacted" popover
  // name members who reacted without ever posting in the thread.
  channelUsers?: UserRecord[]
  personalAssistantPresences?: PersonalAssistantPresenceParticipant[]
  token: string | null
  isPersonalAssistantConversation: boolean
  // First-class external-agent conversation (e.g. DeepSignal): same
  // special-casing as the Personal Assistant (author label, no generic
  // "agent" pill, "thinking" wording), but the display name comes from the
  // channel itself so a second external agent needs no code change here.
  isExternalAgentConversation?: boolean
  externalAgentDisplayName?: string
  // Optional replacement for the default "No messages yet" card when the thread
  // is empty — used to show the external-agent identity + conversation starters.
  emptyState?: ReactNode
  renderContent: (text: string) => ReactNode
  editingMessageId: string | null
  editingContent: string
  updatePending: boolean
  onStartEdit: (messageId: string, content: string) => void
  /**
   * Answer the acknowledgement card on a reply that used restricted sources.
   * Optional: the info drawers render read-only message lists where sharing is
   * not the surface, so they omit it and the card shows without its controls.
   */
  shareRestrictedMessage?: (
    messageId: string,
    input: { expectedContent: string; kind: 'message' | 'scope'; duration: DisclosureDuration },
  ) => Promise<void>
  onChangeEditingContent: (value: string) => void
  onSubmitEdit: (messageId: string) => void
  onCancelEdit: () => void
  onAddReaction: (messageId: string, emoji: string) => void
  onConfirmDelete: (messageId: string, consequence?: MessageDeleteConsequence) => void
  // Opens the reply-thread panel for a message's root (#233); when absent the
  // feed renders no thread affordances.
  onOpenThread?: (rootMessageId: string) => void
  // Scrolls this feed to a message it has loaded and flashes it — where a
  // one-on-one reply's link to an earlier message goes. Absent on a surface
  // that cannot scroll to one; the link then opens that message's thread.
  revealMessageId?: string | null
  onJumpToMessage?: (messageId: string) => void
  onSelectAgent?: (agent: ChannelAgentParticipant) => void
  onSelectUser?: (user: MessageUserIdentity) => void
  resolveThreadParticipant?: (participantId: string) => ThreadParticipant | null
  // Ambient liveness (`useAgentLivenessHint`): one quiet, anonymous line at the
  // bottom while the viewer's just-sent message has produced no signal yet. The
  // host guarantees it is false whenever this surface renders a thinking
  // bubble, so the two never stack.
  showLivenessHint?: boolean
  // Container thread of this feed — the thought-process dialog reads a run's
  // full log from it.
  threadId?: string
  // Where a thinking bubble belongs on this surface. In the channel feed a
  // thread-anchored run gets a compact bubble under its root and only top-level
  // runs get the full bubble at the bottom; a reply panel is already scoped to
  // one root, so every run it is handed lands at the bottom of its list.
  thinkingSurface?: 'channel' | 'thread'
  // Steering a working run from here (`useFeedSteering`): the bubbles' reply
  // control, the line under the viewer's own message, and what the dialog does.
  steering?: FeedSteering
}

export const ChannelMessageFeed = ({
  follow = true,
  bounded = false,
  initialPosition,
  scopeKey,
  projectedReceipt = false,
  readOnly = false,
  revealMessageId,
  authorIdentities,
  canGrantChannelAccess = false,
  channelAdminOnlyPosting,
  viewerCanConfigureAnnouncements,
  channel, channelId,
  documentSessions,
  documentStore,
  feedItems,
  historyStatus,
  optimisticMessages,
  pendingMessages: streamingMessages,
  agentMap,
  agentById,
  meDisplayName,
  meUserId,
  meAvatar,
  channelUsers,
  personalAssistantPresences = [],
  token,
  isPersonalAssistantConversation,
  isExternalAgentConversation = false,
  externalAgentDisplayName,
  emptyState,
  renderContent,
  editingMessageId,
  editingContent,
  updatePending,
  onStartEdit,
  shareRestrictedMessage,
  onChangeEditingContent,
  onSubmitEdit,
  onCancelEdit,
  onAddReaction,
  onConfirmDelete,
  onOpenThread,
  onJumpToMessage,
  onSelectAgent,
  onSelectUser,
  resolveThreadParticipant,
  showLivenessHint = false,
  threadId,
  thinkingSurface = 'channel',
  steering,
}: ChannelMessageFeedProps) => {
  const { t } = useTranslation('channels')
  // The durable message can arrive via WebSocket before the thread SSE closes
  // its preview. Match the actual card, including parallel posts by one run.
  const hasCardPreviews = streamingMessages.some((run) => run.cardPreviews?.length)
  const postedCards = useMemo(() => new Set(!hasCardPreviews ? [] : feedItems.flatMap((item) => {
    if (item.kind !== 'message' || !item.message.metadata?.agentCard) return []
    const card = AgentCardMessageMetadataSchema.shape.agentCard.safeParse(item.message.metadata.agentCard)
    return card.success ? [card.data.cardId] : []
  })), [hasCardPreviews, feedItems])
  const pendingMessages = useMemo(() => postedCards.size === 0 ? streamingMessages : streamingMessages.map((run) =>
    run.cardPreviews?.some((event) => postedCards.has(event.cardId))
      ? { ...run, cardPreviews: run.cardPreviews.filter((event) => !postedCards.has(event.cardId)) } : run),
  [streamingMessages, postedCards])
  const getPresence = usePresenceLookup()
  const personalAssistantPresenceByIdentity = useMemo(
    () => indexPersonalAssistantPresences(personalAssistantPresences),
    [personalAssistantPresences],
  )
  // The Personal Assistant, any external agent (DeepSignal, ...) and Nessie
  // Support read as a first-class assistant conversation: one dedicated author
  // identity, no generic "agent" pill, "thinking" rather than "running".
  // Nessie Support's author is no agent of the reader's, so the channel names it.
  const channelNamesAuthor = isExternalAgentConversation || isNessieSupportChannel(channel)
  const isDedicatedAgentConversation = isPersonalAssistantConversation || channelNamesAuthor
  // A family calls the assistant Nessie whatever its row is named.
  const familyAssistantName = useFamilyAssistantName()
  const assistantFallbackName = isPersonalAssistantConversation
    ? familyAssistantName ?? t('child.personalAssistantName')
    : channelNamesAuthor
      ? externalAgentDisplayName ?? t('child.genericAgent')
      : t('child.genericAgent')
  const [activeActionMessageId, setActiveActionMessageId] = useState<string | null>(null)
  // One identity resolution for both the streaming reply rows and the bubbles.
  // The identity directory is consulted for exactly the agents `agentById`
  // omits — the system-managed tier, which posts into its own DMs. Without it
  // a global agent's thinking bubble and streaming reply carried `⚡` and
  // "Agent" while its persisted rows, which pass an id to `AgentAvatar`,
  // showed the real portrait one line below.
  const lookupAgentIdentity = useAgentIdentityLookup()
  const resolveAgentIdentity = useCallback(
    (agentId: string) => {
      const identity = lookupAgentIdentity(agentId)
      const agent = identity?.retired ? identity : agentById.get(agentId) ?? identity ?? null
      return {
        agent,
        name: isDedicatedAgentConversation && !identity?.retired ? assistantFallbackName : agent?.name ?? t('child.genericAgent'),
      }
    },
    [agentById, assistantFallbackName, isDedicatedAgentConversation, lookupAgentIdentity, t],
  )
  const messageRefs = useMemo(
    () => buildFeedMessageRefs(
      feedItems.flatMap((item) => (item.kind === 'message' ? [item.message] : [])),
      {
        agentName: (agentId) => resolveAgentIdentity(agentId).name,
        ...(onJumpToMessage ? { jumpTo: onJumpToMessage } : {}),
        meUserId,
      },
    ),
    [feedItems, meUserId, onJumpToMessage, resolveAgentIdentity],
  )
  // Full-size attachment viewer, owned here so it works identically from the
  // channel feed, the reply panel, and the info drawers — same seam as the
  // thought-process dialog below.
  const { openAttachment, attachmentViewer } = useAttachmentViewer(token)
  // Same ownership seam as the thought-process dialog: the popup and its
  // minimized chips live with the feed, so the channel and the reply panel get
  // them from one implementation.
  const { chips: documentChips, dialog: documentDialog } = useDocumentStreamDialog(
    documentSessions ?? EMPTY_DOCUMENT_SESSIONS,
    documentStore ?? emptyDocumentStore,
    threadId,
    // Only a feed with a live document surface can be handed a popup to open.
    documentStore !== undefined && pendingMessages.length > 0,
  )
  const { openPostedRun, openThoughtProcess, thoughtProcessDialog } = useThoughtProcessDialog(
    pendingMessages,
    resolveAgentIdentity,
    threadId,
    token,
    steering,
  )
  const menu = useFeedMessageMenu(channelId, channel, threadId ?? undefined)
  const conversation = useMemo(() => channelId
    ? { channelId, menu, openPostedRun: readOnly ? undefined : openPostedRun } : null,
  [channelId, menu, openPostedRun, readOnly])
  // Thread-anchored runs render under the message their reply will hang from;
  // only the channel feed shows those, since a reply panel is already scoped.
  const pendingByRoot = useMemo(
    () =>
      thinkingSurface === 'channel'
        ? groupPendingByRoot(pendingMessages)
        : new Map<string, PendingStreamMessage[]>(),
    [pendingMessages, thinkingSurface],
  )
  const renderThinkingBubble = (entry: PendingStreamMessage) => {
    const identity = resolveAgentIdentity(entry.agentId)
    return (
      <ThinkingBubble
        agent={identity.agent}
        agentName={identity.name}
        entry={entry}
        key={`thinking:${entry.runId}`}
        token={token}
        variant="compact"
        onOpen={openThoughtProcess}
      />
    )
  }
  const resolveReactorName = useResolveReactorName({
    agentById,
    agentMap,
    assistantFallbackName,
    channelUsers,
    feedItems,
    meUserId,
    personalAssistantPresenceByIdentity,
  })
  const conversationScope = scopeKey ?? `${channelId}:${threadId}:${thinkingSurface}`
  const { dateFocusRef, focusedDateKey, onDateFocusCapture } = useFeedDateFocus(conversationScope)
  const { collapsedDateKeys, toggleDateKey, visibleFeedItems } = useCollapsedFeedDates(feedItems, revealMessageId)
  const firstDate = visibleFeedItems[0]?.kind === 'date' ? visibleFeedItems[0] : null
  const transcriptItems = firstDate ? visibleFeedItems.slice(1) : visibleFeedItems
  // The transcript owns measured rows and its initial scroll position. Mount it
  // with actual content, rather than turning a pre-existing empty list into the
  // whole history when the first read answers.
  const hasTranscript = feedItems.length > 0 || optimisticMessages.length > 0
    || pendingMessages.length > 0 || showLivenessHint || documentChips.length > 0
  // Index of the last actual message; a deleted message only leaves a tombstone
  // bubble when something follows it (otherwise it just disappears).
  const lastMessageIndex = transcriptItems.reduce(
    (acc, entry, index) => (entry.kind === 'message' ? index : acc),
    -1,
  )

  return (
    <FeedConversationContext.Provider value={conversation}>
      <FeedMessageRefsContext.Provider value={messageRefs}>
        <div ref={dateFocusRef} className="admin-chat-feed" data-message-feed onFocusCapture={onDateFocusCapture}>
          {historyStatus?.isLoadingOlder ? (
            <div
              aria-live="polite"
              className="px-5 py-2 text-center text-xs text-[color:var(--tx3)]"
              role="status"
            >
              {t('messageFeed.loadingEarlier')}
            </div>
          ) : historyStatus?.olderLoadFailed && historyStatus.hasOlder ? (
            <div className="flex items-center justify-center gap-2 px-5 py-2 text-xs text-[color:var(--danger-text)]">
              <span>{t('messageFeed.earlierError')}</span>
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                onClick={historyStatus.retryOlder}
                type="button"
              >
                {t('messageFeed.retry')}
              </button>
            </div>
          ) : null}

          {feedItems.length === 0 &&
          pendingMessages.length === 0 &&
          optimisticMessages.length === 0 ? (
            historyStatus?.initialQuery?.isLoading ? <Skeleton variant="feed" />
            : historyStatus?.initialQuery?.isError ? (
              <QueryState
                errorLabel={t('messageFeed.error')}
                loadingLabel={t('messageFeed.loading')}
                query={historyStatus.initialQuery}
              >
                {() => null}
              </QueryState>
            ) : emptyState ?? (
              <div className="p-5">
                <div className="admin-card p-4 text-sm text-[color:var(--tx3)]">
                  {t('messageFeed.empty')}
                </div>
              </div>
            )
          ) : null}

          {firstDate ? <FeedDateDivider key={firstDate.key} item={firstDate}
            collapsed={collapsedDateKeys.has(firstDate.key)}
            onToggle={toggleDateKey} /> : null}
          {hasTranscript ? <VirtualTranscript bounded={bounded} items={transcriptItems} follow={follow}
            initialPosition={initialPosition} scopeKey={conversationScope}
            itemKey={(item) => item.kind === 'date' ? `date:${item.key}` : item.message.id}
            retainKeys={[editingMessageId, activeActionMessageId, revealMessageId, focusedDateKey]}
            renderItem={(item, index) => {
            if (item.kind === 'date') return <FeedDateDivider item={item}
              collapsed={collapsedDateKeys.has(item.key)} onToggle={toggleDateKey} />

            if (item.message.deletedAt) {
              return index < lastMessageIndex ? <DeletedBubble key={item.message.id} /> : null
            }

            // A ticket work thread's event row: why its agent woke, not a message.
            const accessEvent = item.message.metadata?.channelAccess
            if (item.message.role === 'system' && !item.message.restricted &&
              (accessEvent === 'requested' || accessEvent === 'requestClosed' || accessEvent === 'granted')) {
              return <ChannelAccessNotice message={item.message} channelId={channelId}
                canGrant={canGrantChannelAccess && !projectedReceipt} />
            }
            const workEvent = ticketWorkEventOf(item.message)
            if (workEvent) {
              return <TicketWorkEventRow event={workEvent} key={item.message.id} message={item.message} />
            }

            const anchoredThinking = pendingByRoot.get(item.message.id) ?? []
            const personalAssistantPresence =
              item.message.agentId && item.message.onBehalfOfUserId
                ? personalAssistantPresenceByIdentity.get(personalAssistantPresenceKey(
                    item.message.agentId,
                    item.message.onBehalfOfUserId,
                  )) ?? null
                : null

            return (
              <Fragment key={item.message.id}>
                <ChannelMessageRow
                  projectedReceipt={projectedReceipt}
                  readOnly={projectedReceipt || readOnly}
                  authorIdentities={authorIdentities}
                  channel={channel}
                  authorIsGuest={channelUsers?.some((user) => user.guest && user.id === item.message.userId)}
                  channelAdminOnlyPosting={channelAdminOnlyPosting}
                  viewerCanConfigureAnnouncements={viewerCanConfigureAnnouncements}
                  activeActionMessageId={activeActionMessageId}
                  agentMap={agentMap}
                  assistantFallbackName={assistantFallbackName}
                  editingContent={editingContent}
                  editingMessageId={editingMessageId}
                  getPresence={getPresence}
                  isDedicatedAgentConversation={isDedicatedAgentConversation}
                  isExternalAgentConversation={isExternalAgentConversation}
                  meAvatar={meAvatar}
                  meDisplayName={meDisplayName}
                  meUserId={meUserId}
                  message={item.message}
                  steeringNote={steering?.subLine?.messageId === item.message.id ? steering.subLine.text : undefined}
                  // The newest message never folds; an older one folds unless
                  // it was drawn whole (`CollapsibleMessageText`).
                  folded={index < lastMessageIndex}
                  personalAssistantPresence={personalAssistantPresence}
                  renderContent={renderContent}
                  resolveReactorName={resolveReactorName}
                  setActiveActionMessageId={setActiveActionMessageId}
                  token={token}
                  updatePending={updatePending}
                  onAddReaction={onAddReaction}
                  onCancelEdit={onCancelEdit}
                  onChangeEditingContent={onChangeEditingContent}
                  onConfirmDelete={onConfirmDelete}
                  onOpenAttachment={openAttachment}
                  onOpenThoughtProcess={openPostedRun}
                  onOpenThread={onOpenThread}
                  onSelectAgent={onSelectAgent}
                  onSelectUser={onSelectUser}
                  onStartEdit={onStartEdit}
                  shareRestrictedMessage={shareRestrictedMessage}
                  onSubmitEdit={onSubmitEdit}
                  resolveThreadParticipant={resolveThreadParticipant}
                />
                {anchoredThinking.map((entry) => renderThinkingBubble(entry))}
              </Fragment>
            )
          }} footer={<>
          {optimisticMessages.map((entry) => (
            <OptimisticMessageRow
              entry={entry}
              getPresence={getPresence}
              key={entry.clientId}
              meAvatar={meAvatar}
              meDisplayName={meDisplayName}
              meUserId={meUserId}
              renderContent={renderContent}
              token={token}
            />
          ))}

          <ChannelLiveStreamTail
            isDedicatedAgentConversation={isDedicatedAgentConversation}
            onOpenThoughtProcess={openThoughtProcess}
            pendingMessages={pendingMessages}
            renderContent={renderContent}
            resolveAgentIdentity={resolveAgentIdentity}
            thinkingSurface={thinkingSurface}
            token={token}
          />
          {/* No run exists yet; the anonymous line carries no agent identity. */}
          {showLivenessHint ? <AgentLivenessHint /> : null}

          {documentChips}
          <div className="h-3" />
          </>} /> : null}
          {attachmentViewer}
          {documentDialog}
          {thoughtProcessDialog}
        </div>
      </FeedMessageRefsContext.Provider>
    </FeedConversationContext.Provider>
  )
}
