import { useCallback, useMemo, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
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
import { AgentPreviewBanner } from '../../agents/setup/AgentPreviewBanner'
import { AgentPersonalPlanUsage } from '../../local-inference/AgentPersonalPlanUsage'
import { DropZoneOverlay } from '../../../shared/DropZoneOverlay'
import { ChannelComposer } from '../ChannelComposer'
import { channelRoomControls } from '../channel-room-controls'
import {
  ChannelMessageFeed,
  type MessageHistoryStatus,
} from '../ChannelMessageFeed'
import { ChannelSearchPanel } from '../ChannelSearchPanel'
import { ChannelTabBar } from '../ChannelTabBar'
import { ChannelTabPanels } from '../ChannelTabPanels'
import { ExternalAgentIntro } from '../ExternalAgentIntro'
import { useFeedSteering } from '../useFeedSteering'
import { AgentSessionHome, type AgentSessionHomeProps } from '../../agents/conversations/AgentSessionHome'
import { AgentConversationBrowser } from '../../agents/conversations/AgentConversationBrowser'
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
import { useResearchComposerButton } from '../../deep-water/useResearchComposerButton'
import { ConversationSurfaceHeader } from './ConversationSurfaceHeader'
import { ChannelPostRefusal } from '../ChannelPostRefusal'
import type { WorkThreadComposer } from '../../ticket-work/WorkThreadReadOnlyNotice'
/** Whose conversations, held in which DM, with which one on screen. */
type AgentDmConversations = { activeThreadId: string | null; agent: AgentRecord; channelId: string }

export interface ChannelConversationSurfaceProps {
  /** An owning editor supplies its own contextual bar over the same conversation. */
  header?: ReactNode
  emptyState?: ReactNode
  sessionHome?: AgentSessionHomeProps | null
  /** An agent DM's conversations as a column below the header, where one fits. */
  conversationsColumn: AgentDmConversations | null
  /** An agent DM's conversations as its first section, where no column holds them. */
  conversationsTab: AgentDmConversations | null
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
  agentTabAvailable: boolean
  agentsTabAvailable: boolean
  boundAgents: AgentRecord[]
  // The single agent a direct conversation is with, when there is one. Its
  // To-dos and Triggers sections hang off it.
  conversationAgent: AgentRecord | null
  // The agents whose tools this room offers — a set, because an ordinary room
  // an agent works in has a conversations doorway too, while tabs need one agent.
  chatToolAgents: readonly AgentRecord[]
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
  agentTabAvailable,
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
  executorLauncher,
  kelpieControl,
  externalAgentIdentity,
  feedItems,
  feedScroll,
  messageHistory,
  isConversationSurface,
  isExternalAgentConversation,
  isPersonalAssistantConversation,
  triggersTabAvailable,
  todosTabAvailable,
  personalAssistantPresences,
  sessionHome,
  mentionEntities,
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
  const { t } = useTranslation('channels')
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
  } = messageActions
  const meAvatar = useMemo(() => ({ avatarAttachmentId: me.user.avatarAttachmentId, avatarUrl: me.user.avatarUrl }),
    [me.user.avatarAttachmentId, me.user.avatarUrl])
  const shareMessageMutation = shareRestricted.mutateAsync
  const shareMessage = useCallback(async (messageId: string,
    input: Omit<Parameters<typeof shareMessageMutation>[0], 'messageId'>) => {
    await shareMessageMutation({ messageId, ...input })
  }, [shareMessageMutation])
  const saveMessageEdit = useCallback((messageId: string) => void submitEdit(messageId), [submitEdit])
  const researchButton = useResearchComposerButton(composer.message)
  // The same derivation the header uses, so the composer and the Join action
  // can never disagree about whether this person is in the room.
  const roomControls = channelRoomControls({ activeChannel, isPersonalAssistantConversation })
  const callerName = activeCall?.startedByDisplayName ?? null
  const canPostHere = roomControls.canPost && !sessionHome && !workThread?.readOnly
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

  return (
    <div
      className="admin-chat-surface relative flex min-w-0 flex-1 flex-col"
      // Tapping back into the conversation dismisses an open reply thread —
      // the desktop equivalent of the scrim the tablet layout already has.
      // Capture phase, so a reply control that opens a *different* thread runs
      // afterwards and cancels this close rather than racing it.
      onClickCapture={replyThread.closeThreadFromConversation}
      {...chatDrop.dropHandlers}
    >
      {header ?? <ConversationSurfaceHeader surface={props} />}


      {search.searchOpen ? (
        <ChannelSearchPanel
          searchQuery={search.searchQuery}
          searchResults={search.searchResults}
          onChangeQuery={search.setSearchQuery}
          onClose={search.closeSearch}
          onSelectResult={(messageId) => {
            search.jumpToMessage(messageId)
            search.closeSearch()
          }}
        />
      ) : null}

      <AgentPreviewBanner />

      {activeCall?.meetingUri && callerName ? (
        <CallBanner callerName={callerName} meetingUri={activeCall.meetingUri} />
      ) : null}

      {activeChannel?.type === 'standard' && activeChannel.mandatoryAnnouncements
        && !isConversationSurface ? (
          <div className="border-b border-[color:var(--bd)] px-5 py-2 text-xs text-[color:var(--tx2)]"
            role="status">
            {t('overhaul.adminAnnouncementNote')}
          </div>
        ) : null}

      {/* Below the header, an agent DM's conversations column where one
          stands, beside the sections it lists conversations into. */}
      <div className="flex min-h-0 flex-1">
        {conversationsColumn ? (
          <AgentConversationBrowser
            {...conversationsColumn}
            key={conversationsColumn.agent.id}
            layout="column"
          />
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ChannelTabBar
            showAgentTab={agentTabAvailable}
            showConversationsTab={conversationsTab !== null}
            showAgentsTab={agentsTabAvailable}
            showAutomationsTab={!isConversationSurface}
            showTriggersTab={triggersTabAvailable}
            showTodosTab={todosTabAvailable}
            visibleActiveTab={visibleActiveTab}
            onSelectTab={setActiveTab}
          />

          <div
            className={visibleActiveTab === 'automations'
              ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
              : 'min-h-0 flex-1 overflow-x-hidden overflow-y-auto'}
            data-testid="channel-content-scroll"
            ref={feedScroll.containerRef}
          >
            <div className={visibleActiveTab === 'automations' ? 'flex min-h-0 flex-1 flex-col' : undefined}
              ref={feedScroll.contentRef}>
              {visibleActiveTab === 'messages' && sessionHome ? <AgentSessionHome {...sessionHome} />
                : visibleActiveTab === 'messages' ? (
                <ChannelMessageFeed
                  channelAdminOnlyPosting={activeChannel?.adminOnlyPosting}
                  viewerCanConfigureAnnouncements={activeChannel?.viewerCanConfigureAnnouncements}
                  channelId={activeChannel?.id ?? null}
                  documentSessions={documentSessions}
                  documentStore={documentStore}
                  agentById={agentMap}
                  agentMap={agentMap}
                  channelUsers={channelUsers}
                  personalAssistantPresences={personalAssistantPresences}
                  editingContent={editingContent}
                  editingMessageId={editingMessageId}
                  externalAgentDisplayName={activeChannel?.label}
                  feedItems={feedItems}
                  revealMessageId={search.revealMessageId}
                  historyStatus={messageHistory}
                  isExternalAgentConversation={isExternalAgentConversation}
                  isPersonalAssistantConversation={isPersonalAssistantConversation}
                  meAvatar={meAvatar}
                  meDisplayName={me.user.displayName}
                  meUserId={me.user.id}
                  optimisticMessages={composer.optimisticMessages}
                  pendingMessages={pendingMessages}
                  renderContent={renderContent}
                  steering={steering.feed}
                  showLivenessHint={channelLiveness.visible}
                  threadId={activeThreadId ?? undefined}
                  token={token}
                  updatePending={updatePending}
                  emptyState={
                    isExternalAgentConversation && externalAgentIdentity ? (
                      <ExternalAgentIntro
                        identity={externalAgentIdentity}
                        onSelectStarter={(prompt) => void composer.sendText(prompt)}
                      />
                    ) : emptyState
                  }
                  shareRestrictedMessage={shareMessage}
                  onAddReaction={addReaction}
                  onCancelEdit={cancelEdit}
                  onChangeEditingContent={changeEditingContent}
                  onConfirmDelete={confirmDelete}
                  onOpenThread={replyThread.openThread}
                  onJumpToMessage={search.jumpToMessage}
                  onSelectAgent={
                    isPersonalAssistantConversation ? undefined : onSelectMessageAgent
                  }
                  onSelectUser={activeChannel?.type === 'dm' ? undefined : onSelectMessageUser}
                  onStartEdit={startEdit}
                  onSubmitEdit={saveMessageEdit}
                  resolveThreadParticipant={replyThread.resolveThreadParticipant}
                />
              ) : null}

              {visibleActiveTab === 'conversations' && conversationsTab ? (
                <AgentConversationBrowser
                  {...conversationsTab}
                  key={conversationsTab.agent.id}
                  layout="tab"
                />
              ) : null}

              <ChannelTabPanels
                activeThreadId={activeThreadId}
                activeChannel={activeChannel}
                boundAgents={boundAgents}
                conversationAgent={conversationAgent}
                isConversationSurface={isConversationSurface}
                isPersonalAssistantConversation={isPersonalAssistantConversation}
                personalAssistantPresences={personalAssistantPresences}
                currentUserId={me.user.id}
                visibleActiveTab={visibleActiveTab}
                onCreateAgent={onCreateAgent}
              />
            </div>
          </div>

          {/* The composer, or why it is not here (`ChannelPostRefusal`). */}
          {visibleActiveTab === 'messages' && !sessionHome ? (
            <ChannelPostRefusal postRefusal={roomControls.postRefusal} workThread={workThread} />
          ) : null}

          {visibleActiveTab === 'messages' && !sessionHome && roomControls.canPost && !workThread?.readOnly ? (
            <>
              {activeChannel?.adminOnlyPosting && activeChannel.visibility === 'public'
                && !isConversationSurface ? (
                  <label className="flex items-center gap-2 px-5 pb-1 text-xs text-[color:var(--tx2)]">
                    <input checked={composer.requiresConfirmation}
                      className="accent-[var(--accent)]"
                      disabled={composer.isSendPending || composer.hasUnresolvedAttempt}
                      onChange={(event) => composer.setRequiresConfirmation(event.target.checked)}
                      type="checkbox" />
                    {t('overhaul.requiresConfirmation')}
                  </label>
                ) : null}
              {steering.threadLink}
              {conversationAgent && activeChannel?.type === 'dm' && !activeChannel.isGroupDm
                && activeChannel.dmUserId === me.user.id ? <div className="px-5">
                  <AgentPersonalPlanUsage agentId={conversationAgent.id} />
                </div> : null}
            <ChannelComposer canSetGoal={Boolean(conversationAgent)}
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
              placeholder={steering.placeholder}
              onChangeMessage={composer.setMessage}
              onDismissPendingAgent={composer.dismissPendingAgent}
              onDismissSecretCapture={composer.dismissSecretCapture}
              mentionInvite={composer.mentionInvite}
              onInsertAtSign={() => composer.mentionRef.current?.insertAtSign()}
              onInsertEmoji={composer.insertEmoji}
              onInsertHashSign={() => composer.mentionRef.current?.insertHashSign()}
              onInvitePendingAgent={(agentId) => void composer.invitePendingAgent(agentId)}
              onConfirmSecretCapture={composer.confirmSecretCapture}
              researchButton={researchButton}
              onOpenExecutorRun={executorLauncher.open}
              executorLeaseIndicator={executorLauncher.leaseIndicator}
              kelpieControl={kelpieControl}
              onOversizePaste={composer.setOversizePaste}
              onSubmitForm={(event) => {
                feedScroll.pinToBottom()
                channelLiveness.markSent()
                void composer.sendMessageSubmit(event)
              }}
              onSubmitText={(text, agentMentions, options) => {
                feedScroll.pinToBottom()
                channelLiveness.markSent()
                void composer.sendText(text, agentMentions, options)
              }}
              secretCapture={composer.secretCapture}
            />
            </>
          ) : null}
        </div>
      </div>

      {deleteConfirm}
      <DropZoneOverlay active={chatDrop.isDragging} label={t('overhaul.dropFiles')} />
    </div>
  )
}
