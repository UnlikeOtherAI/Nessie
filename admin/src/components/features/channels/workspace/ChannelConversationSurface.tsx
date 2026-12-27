import { ConversationStack } from '../../../../lib/interface/catalogue.generated'
import { ScreenSlots } from '../../../shared/interface/ScreenSlots'
import { userDisplayLabel } from '../../../../lib/user-display-label'
import { Suspense, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { lazyDoorway } from '../../../../hooks/lazy-doorway'
import { Skeleton } from '../../../primitives/Skeleton'
import type { ExternalAgentIdentity } from '../../../../facades/integrations/hooks'
import type {
  AgentRecord,
  CallRecord,
  ChannelRecord,
  MeResponse,
  PersonalAssistantPresenceParticipant,
  UserRecord,
} from '../../../../lib/api-client'
import { CallBanner } from '../../../shared/CallBanner'
import { DropZoneOverlay } from '../../../shared/DropZoneOverlay'
import { channelRoomControls } from '../channel-room-controls'
import {
  ChannelMessageFeed,
  type MessageHistoryStatus,
} from '../ChannelMessageFeed'
import { ChannelTabPanels, ChannelTabStrip } from '../ChannelTabPanels'
import { ConversationScrollPane, feedActionProps } from '../ConversationPane'
import { useFeedSteering } from '../useFeedSteering'
import type { ChannelTitleFavorite } from '../ChannelFavoriteButton'
import type { ConversationRenameDoorway } from '../rename-conversation'
import { buildFeedItems } from '../channel-feed'
import { type ChannelAgentParticipant, type MessageUserIdentity } from '../channel-participants'
import { type ChannelTab } from '../channel-tabs'
import { type ChatToolId } from '../tool-rail/chat-tools'
import { useAgentLivenessHint } from '../useAgentLivenessHint'
import { useChannelComposer } from '../useChannelComposer'
import { useFileDrop } from '../../../../hooks/useFileDrop'
import type { useShareRestrictedMessage } from '../../../../facades/messages/hooks'
import { useStickToBottom } from '../../../../hooks/useStickToBottom'
import type { DocumentStreamStore } from '../../../../facades/threads/document-stream-store'
import type { DocumentStreamEntry } from '../../../../facades/threads/document-stream-entries'
import type { PendingStreamMessage } from '../../../../facades/threads/thinking'
import type { useChannelMessageActions } from '../useChannelMessageActions'
import type { useChannelMentions } from './useChannelMentions'
import type { useChannelMessageSearch } from './useChannelMessageSearch'
import type { useExecutorRunLauncher } from './useExecutorRunLauncher'
import type { useReplyThread } from '../useReplyThread'
import { usePhoneLayout } from '../../../../navigation/mobile-shell'
import { ConversationSurfaceComposer } from './ConversationSurfaceComposer'
import { ConversationSurfaceHeader } from './ConversationSurfaceHeader'
import { useConversationMoveDoorway } from './useConversationMoveDoorway'
import type { AgentSessionHomeState } from './useAgentSessionHome'
import { ChannelPostRefusal } from '../ChannelPostRefusal'
import { SupervisionNotice } from '../../supervision/SupervisionNotice'
import { AgentHoursNotice } from '../../member-rules/AgentHoursNotice'
import type { WorkThreadComposer } from '../../ticket-work/WorkThreadReadOnlyNotice'
const ChannelSearchPanel = lazyDoorway(() =>
  import('../ChannelSearchPanel').then((module) => module.ChannelSearchPanel))
const ExternalAgentIntro = lazyDoorway(() =>
  import('../ExternalAgentIntro').then((module) => module.ExternalAgentIntro))
const AgentSessionHome = lazyDoorway(() =>
  import('../../agents/conversations/AgentSessionHome').then((module) => module.AgentSessionHome))
const AgentConversationBrowser = lazyDoorway(() =>
  import('../../agents/conversations/AgentConversationBrowser').then((module) => module.AgentConversationBrowser))

/** Whose conversations, held in which DM, with which one on screen. */
type AgentDmConversations = { activeThreadId: string | null; agent: AgentRecord; channelId: string }

export interface ChannelConversationSurfaceProps {
  /** An owning editor supplies its own contextual bar over the same conversation. */
  header?: ReactNode
  emptyState?: ReactNode | ((send: (text: string) => void) => ReactNode)
  /** An agent DM's home, shown in place of a feed while no conversation is open. */
  sessionHome?: AgentSessionHomeState | null
  /** An agent DM's conversations as a column below the header, where one fits. */
  conversationsColumn: AgentDmConversations | null
  /** An agent DM's conversations as its first section, where no column holds them. */
  conversationsTab: AgentDmConversations | null
  packageEditor?: boolean
  /** No room tabs: only the messages and the composer (`ChannelWorkspaceScope.messagesOnly`). */
  messagesOnly?: boolean
  activeCall: CallRecord | null | undefined
  activeChannel: ChannelRecord | null
  /**
   * The thread on screen: the room's General thread, or the conversation the
   * route names (docs/plans/2026-09-08-agent-conversations.md).
   */
  activeThreadId: string | null
  /** Set only inside a conversation; the header then names it, not the room. */
  conversation: { eyebrow: string; title: string } | null
  /** The header's rename doorway; the page owns the rule and the dialog. */
  conversationRename: ConversationRenameDoorway | null
  agentMap: Map<string, AgentRecord>
  agentsTabAvailable: boolean
  boundAgents: AgentRecord[]
  // The single agent a direct conversation is with, when there is one. Its
  // To-dos and Triggers sections hang off it, and the header opens its page.
  conversationAgent: AgentRecord | null
  /** Opens a route as the person's own navigation; the page owns it. */
  onOpenRoute: (path: string) => void
  // The agents whose tools this room offers — a set, because an ordinary room
  // an agent works in has a conversations doorway too, while tabs need one agent.
  chatToolAgents: readonly AgentRecord[]
  /**
   * Receives the corner above the composer where the agent's browser stands
   * as a miniature while it is open (`ChatBrowserPip`).
   */
  browserPipSlot?: (element: HTMLDivElement | null) => void
  /** The viewer's conversation with themselves carries their own Browser. */
  selfBrowser: boolean
  callEligible: boolean
  callStarting: boolean
  voiceCallActive: boolean
  voiceCallSupported: boolean
  channelLiveness: ReturnType<typeof useAgentLivenessHint>
  channelUsers: UserRecord[]
  chatDrop: ReturnType<typeof useFileDrop>
  /** What the composer says while no working run would read a message (`useFeedSteering`). */
  composePlaceholder: string
  composer: Pick<
    ReturnType<typeof useChannelComposer>,
    | 'attachments'
    | 'confirmSecretCapture'
    | 'dismissPendingAgent'
    | 'dismissSecretCapture'
    | 'hasUnresolvedAttempt'
    | 'mentionInvite'
    | 'insertEmoji'
    | 'inviteErrors'
    | 'invitePendingAgent'
    | 'invitingAgentId'
    | 'isSendPending'
    | 'sendError'
    | 'mentionRef'
    | 'message'
    | 'requiresConfirmation'
    | 'setRequiresConfirmation'
    | 'optimisticMessages'
    | 'pendingAgentInvites'
    | 'sendMessageSubmit'
    | 'sendText'
    | 'setMessage'
    | 'setOversizePaste'
    | 'secretCapture'
  >
  // Live document composition for this conversation; the feed owns the popup.
  documentSessions: DocumentStreamEntry[]
  documentStore: DocumentStreamStore
  executorLauncher: ReturnType<typeof useExecutorRunLauncher>
  kelpieControl?: ReactNode
  externalAgentIdentity: ExternalAgentIdentity | null
  feedItems: ReturnType<typeof buildFeedItems>
  feedScroll: ReturnType<typeof useStickToBottom>
  messageHistory: MessageHistoryStatus
  isConversationSurface: boolean
  isExternalAgentConversation: boolean
  isPersonalAssistantConversation: boolean
  /** The project a conversation's Tickets tab lists ticket work for; null where it has none. */
  ticketsProjectId: string | null
  triggersTabAvailable: boolean
  todosTabAvailable: boolean
  personalAssistantPresences: PersonalAssistantPresenceParticipant[]
  joinPending: boolean
  mentionEntities: ReturnType<typeof useChannelMentions>['mentionEntities']
  messageActions: Pick<
    ReturnType<typeof useChannelMessageActions>,
    | 'addReaction'
    | 'cancelEdit'
    | 'changeEditingContent'
    | 'confirmDelete'
    | 'deleteConfirm'
    | 'editingContent'
    | 'editingMessageId'
    | 'startEdit'
    | 'submitEdit'
    | 'updatePending'
  >
  me: MeResponse
  onCallButton: () => void
  /** Opens one of `chatToolAgents`' tools; the page owns the route. */
  onOpenChatTool: (tool: ChatToolId) => void
  onCreateAgent: () => void
  onJoin: () => void
  onOpenDetails: () => void
  onOpenMembers: () => void
  onSelectMessageAgent: (agent: ChannelAgentParticipant) => void
  onSelectMessageUser: Dispatch<SetStateAction<MessageUserIdentity | null>>
  onToggleSearch: () => void
  pendingMessages: PendingStreamMessage[]
  renderContent: ReturnType<typeof useChannelMentions>['renderContent']
  replyThread: ReturnType<typeof useReplyThread>
  search: ReturnType<typeof useChannelMessageSearch>
  shareRestricted: ReturnType<typeof useShareRestrictedMessage>
  setActiveTab: (tab: ChannelTab) => void
  titleFavorite: ChannelTitleFavorite | null
  token: string | null
  visibleActiveTab: ChannelTab
  /** Set when this is a ticket's work thread: who may write there, and what a message does. */
  workThread: WorkThreadComposer | null
  postingNotice: ReactNode
}

/**
 * The channel detail column. It is deliberately presentational: route and
 * selection state stay in `ChannelsPage`, while the root page can stay small
 * enough to make the phone navigation boundary obvious.
 */
export const ChannelConversationSurface = (props: ChannelConversationSurfaceProps) => {
  const {
  header,
  emptyState,
  activeCall,
  activeChannel,
  activeThreadId,
  agentMap,
  agentsTabAvailable,
  boundAgents,
  channelLiveness,
  channelUsers,
  chatDrop,
  composePlaceholder,
  composer,
  conversationAgent,
  conversationsColumn,
  conversationsTab,
  documentSessions,
  documentStore,
  externalAgentIdentity,
  feedItems,
  feedScroll,
  messageHistory,
  isConversationSurface,
  isExternalAgentConversation,
  isPersonalAssistantConversation,
  ticketsProjectId,
  triggersTabAvailable,
  todosTabAvailable,
  personalAssistantPresences,
  sessionHome,
  messageActions,
  me,
  onCreateAgent,
  onSelectMessageAgent,
  onSelectMessageUser,
  pendingMessages,
  renderContent,
  replyThread,
  search,
  shareRestricted,
  setActiveTab,
  token,
  visibleActiveTab,
  workThread,
  } = props
  const { t } = useTranslation(['channels', 'inbox'])
  const { deleteConfirm } = messageActions
  // The same derivation the header uses, so the composer and the Join action
  // can never disagree about whether this person is in the room.
  const roomControls = channelRoomControls({ activeChannel, isPersonalAssistantConversation })
  // One move per surface: the header's menu and the Triggers tab press the same one.
  const conversationMove = useConversationMoveDoorway({ activeChannel, activeThreadId, conversationAgent })
  const callerName = activeCall?.startedByDisplayName ?? null
  const canPostHere = roomControls.canPost && !sessionHome && !workThread?.readOnly && !props.postingNotice
  // The main chat's steering: its composer's promise, the row pointing at a
  // run's thread, the line under the viewer's own message and what a run's
  // thought process takes.
  const steering = useFeedSteering({
    activeChannel, activeThreadId, agents: boundAgents, canPost: canPostHere, currentUserId: me.user.id,
    exchangeRootId: null,
    idlePlaceholder: composePlaceholder, jumpHere: search.jumpToMessage,
    messages: feedItems.flatMap((item) => (item.kind === 'message' ? [item.message] : [])),
    openThread: replyThread.openThread, pending: pendingMessages, users: channelUsers,
  })
  // One box, in one of two places: the middle of the agent home where the page
  // has room, the bottom edge everywhere else.
  const phoneLayout = usePhoneLayout()
  const homeShown = visibleActiveTab === 'messages' && Boolean(sessionHome)
  const unreadChannelId = activeChannel?.type === 'standard' && !isConversationSurface
    && activeThreadId === activeChannel.defaultThreadId && (activeChannel.unreadCount ?? 0) > 0
    ? activeChannel.id : null
  const surfaceComposer = (
    <ConversationSurfaceComposer
      inline={homeShown && !phoneLayout}
      placeholder={sessionHome ? composePlaceholder : steering.placeholder}
      surface={props}
      threadLink={steering.threadLink}
    />
  )

  return (
    <div
      className="admin-chat-surface relative flex min-w-0 flex-1 flex-col"
      // Tapping back into the conversation dismisses an open reply thread —
      // the desktop equivalent of the scrim the tablet layout already has.
      // Capture phase, so a reply control that opens a *different* thread runs
      // afterwards and cancels this close rather than racing it.
      onClickCapture={replyThread.closeThreadFromConversation}
      {...(canPostHere || sessionHome ? chatDrop.dropHandlers : {})}
    >
      {header ?? <ConversationSurfaceHeader conversationMove={conversationMove} surface={props} />}


      {search.searchOpen ? (
        <Suspense fallback={null}>
          <ChannelSearchPanel
            searchQuery={search.searchQuery}
            locating={search.locating}
            results={search.results}
            onChangeQuery={search.setSearchQuery}
            onClose={search.closeSearch}
            onSelectResult={search.selectResult}
          />
        </Suspense>
      ) : null}

      {activeCall?.meetingUri ? (
        <CallBanner callerName={callerName} meetingUri={activeCall.meetingUri} />
      ) : null}

      {activeChannel?.type === 'standard' && activeChannel.mandatoryAnnouncements
        && !isConversationSurface ? (
          <div className="border-b border-[color:var(--bd)] px-5 py-2 text-xs text-[color:var(--tx2)]"
            role="status">
            {t('overhaul.adminAnnouncementNote')}
          </div>
        ) : null}

      {/* A room a supervised member shares with an agent says so to everyone in it. */}
      <SupervisionNotice channelId={activeChannel?.id} />
      {/* Outside the hours a member's admins set, when the agents here answer again. */}
      <AgentHoursNotice withAgent={boundAgents.length > 0} />

      {/* Below the header, an agent DM's conversations column where one
          stands, beside the sections it lists conversations into. */}
      <div className="flex min-h-0 flex-1">
        {conversationsColumn ? (
          <Suspense fallback={<Skeleton className="w-64 shrink-0 p-3" count={6} variant="list" />}>
            <AgentConversationBrowser
              {...conversationsColumn}
              key={conversationsColumn.agent.id}
              layout="column"
            />
          </Suspense>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ScreenSlots layout={ConversationStack}>{{
            tabs: (
              !props.packageEditor && !props.messagesOnly ? <ChannelTabStrip
                showConversationsTab={conversationsTab !== null}
                showAgentsTab={agentsTabAvailable}
                showAutomationsTab={!isConversationSurface}
                showTicketsTab={ticketsProjectId !== null}
                showTriggersTab={triggersTabAvailable}
                showTodosTab={todosTabAvailable}
                visibleActiveTab={visibleActiveTab}
                onSelectTab={setActiveTab}
              /> : null
            ),
            transcript: (
              <div className="relative flex min-h-0 flex-1 flex-col">
              <ConversationScrollPane
                className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
                contentClassName={homeShown ? 'flex min-h-full flex-col' : undefined}
                scroll={feedScroll}
                testId="channel-content-scroll"
              >
                  {visibleActiveTab === 'messages' && sessionHome ? (
                    <Suspense fallback={<Skeleton className="p-6" variant="feed" />}>
                      <AgentSessionHome
                        composer={phoneLayout ? null : surfaceComposer}
                        home={sessionHome}
                        locked={composer.isSendPending || composer.hasUnresolvedAttempt}
                      />
                    </Suspense>
                  ) : visibleActiveTab === 'messages' ? (
                    <ChannelMessageFeed
                      {...feedActionProps(messageActions)}
                      readOnly={!canPostHere}
                       canGrantChannelAccess={Boolean(activeChannel?.viewerIsMember && activeChannel.visibility === 'protected'
                         && !activeChannel.archivedAt && !props.messagesOnly && !props.packageEditor)}
                      channelAdminOnlyPosting={activeChannel?.adminOnlyPosting}
                      viewerCanConfigureAnnouncements={activeChannel?.viewerCanConfigureAnnouncements}
                      channel={activeChannel}
                      channelId={activeChannel?.id ?? null}
                      documentSessions={documentSessions}
                      documentStore={documentStore}
                      agentById={agentMap}
                      agentMap={agentMap}
                      channelUsers={channelUsers}
                      personalAssistantPresences={personalAssistantPresences}
                      externalAgentDisplayName={activeChannel?.label}
                      feedItems={feedItems}
                      revealMessageId={search.revealMessageId}
                      historyStatus={messageHistory}
                      isExternalAgentConversation={isExternalAgentConversation}
                      isPersonalAssistantConversation={isPersonalAssistantConversation}
                      meAvatar={{
                        avatarAttachmentId: me.user.avatarAttachmentId,
                        avatarUrl: me.user.avatarUrl,
                      }}
                      meDisplayName={userDisplayLabel(me.user.displayName)}
                      meUserId={me.user.id}
                      optimisticMessages={composer.optimisticMessages}
                      pendingMessages={pendingMessages}
                      renderContent={renderContent}
                      steering={steering.feed}
                      showLivenessHint={channelLiveness.visible}
                      threadId={activeThreadId ?? undefined}
                      token={token}
                      emptyState={
                        isExternalAgentConversation && externalAgentIdentity ? (
                          <Suspense fallback={null}>
                            <ExternalAgentIntro
                              identity={externalAgentIdentity}
                              onSelectStarter={(prompt) => void composer.sendText(prompt)}
                            />
                          </Suspense>
                        ) : (typeof emptyState === 'function'
                          ? emptyState((text) => void composer.sendText(text)) : emptyState) ?? (unreadChannelId ? (
                          <div className="p-5">
                            <div className="admin-card flex flex-wrap items-center gap-3 p-4 text-sm text-[color:var(--tx3)]">
                              <span>{t('messageFeed.unreadInConversations')}</span>
                              <button className="admin-button admin-button-secondary admin-button-compact" type="button"
                                onClick={() => props.onOpenRoute(`/unread-messages?channelId=${encodeURIComponent(unreadChannelId)}`)}>
                                {t('inbox:unread.title')}
                              </button>
                            </div>
                          </div>
                        ) : undefined)
                      }
                      shareRestrictedMessage={async (messageId, input) => {
                        await shareRestricted.mutateAsync({ messageId, ...input })
                      }}
                      onOpenThread={replyThread.openThread}
                      onJumpToMessage={search.jumpToMessage}
                      onSelectAgent={
                        isPersonalAssistantConversation ? undefined : onSelectMessageAgent
                      }
                      onSelectUser={activeChannel?.type === 'dm' ? undefined : onSelectMessageUser}
                      resolveThreadParticipant={replyThread.resolveThreadParticipant}
                    />
                  ) : null}

                  {visibleActiveTab === 'conversations' && conversationsTab ? (
                    <Suspense fallback={<Skeleton className="p-4" count={6} variant="list" />}>
                      <AgentConversationBrowser
                        {...conversationsTab}
                        key={conversationsTab.agent.id}
                        layout="tab"
                      />
                    </Suspense>
                  ) : null}

                  <ChannelTabPanels
                    activeThreadId={activeThreadId}
                    activeChannel={activeChannel}
                    boundAgents={boundAgents}
                    conversationAgent={conversationAgent}
                    isPersonalAssistantConversation={isPersonalAssistantConversation}
                    personalAssistantPresences={personalAssistantPresences}
                    currentUserId={me.user.id}
                    ticketsProjectId={ticketsProjectId}
                    triggersTabAvailable={triggersTabAvailable}
                    conversationMove={conversationMove}
                    visibleActiveTab={visibleActiveTab}
                    onCreateAgent={onCreateAgent}
                  />
              </ConversationScrollPane>
              {visibleActiveTab === 'messages' ? (
                <div className="browser-pip-slot" ref={props.browserPipSlot} />
              ) : null}
              </div>
            ),
            composer: (
              <>
                {/* The composer, or why it is not here (`ChannelPostRefusal`). On the
                    agent home it stands in the middle of the page where there is room,
                    and here, at the bottom edge like any chat's, on a phone. */}
                {visibleActiveTab === 'messages' && !sessionHome ? (
                  <ChannelPostRefusal
                    joinPending={props.joinPending}
                    onJoin={props.onJoin}
                    postRefusal={roomControls.postRefusal}
                    workThread={workThread}
                  />
                ) : null}
                {visibleActiveTab === 'messages' && props.postingNotice}
                {visibleActiveTab === 'messages'
                  && (sessionHome ? phoneLayout : canPostHere)
                  ? surfaceComposer : null}
              </>
            ),
          }}</ScreenSlots>
        </div>
      </div>

      {deleteConfirm}
      <DropZoneOverlay active={chatDrop.isDragging && (canPostHere || Boolean(sessionHome))} label={t('overhaul.dropFiles')} />
    </div>
  )
}
