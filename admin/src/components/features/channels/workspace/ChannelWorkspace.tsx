import { useState } from 'react'
import type { ChannelRecord } from '../../../../lib/api-client'
import { PrivateChannelDoor } from '../PrivateChannelAccess'
import { QueryState } from '../../../shared/QueryState'
import { Outlet } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useChannelPlaceableAgents } from '../../../../facades/agents/hooks'
import { useChannels } from '../../../../facades/channels/hooks'
import { useExternalAgentIdentity } from '../../../../facades/integrations/hooks'
import {
  isExternalAgentChannel,
  isGlobalAgentChannel,
  isPersonalAssistantChannel,
  usePersonalAssistant,
} from '../../../../facades/personal-assistant/hooks'
import { useConversation } from '../../../../facades/threads/hooks'
import { usePersonalAssistantCall, useVoiceCapability } from '../../../../facades/voice/hooks'
import { useUsers } from '../../../../facades/users/hooks'
import { useShellState } from '../../../../providers/ShellStateContext'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useIsOrganizationAdmin, useNavigationStyle } from '../../../../facades/auth/hooks'
import { type ChannelAgentParticipant, type MessageUserIdentity } from '../channel-participants'
import { areConversationParticipantsSettled } from '../channel-tabs'
import type { ConversationRenameDoorway } from '../rename-conversation'
import { useConversationTitleEdit } from '../useConversationTitleEdit'
import { chatToolHeaderActions, isSelfConversation } from '../tool-rail/chat-tools'
import { agentPageHeaderActions } from '../agent-page-doorway'
import { resolveUserDmLabel } from '../channel-header-presentation'
import { ResearchBriefHost } from '../../deep-water/ResearchBriefHost'
import { conversationDisplayTitle, conversationRoomEyebrow } from '../../../../facades/agents/conversations/conversation-presentation'
import { ChannelOverlays } from './ChannelOverlays'
import { ChannelConversationSurface } from './ChannelConversationSurface'
import { useChannelCall } from './useChannelCall'
import { useChannelTab } from './useChannelTab'
import { useConversationsColumnFit } from './useConversationsColumnFit'
import { useChannelTitleFavorite } from './useChannelTitleFavorite'
import { useChannelParticipants } from './useChannelParticipants'
import { useChannelChatTools } from './useChannelChatTools'
import { useChannelMessageSurface } from './useChannelMessageSurface'
import { useConversationDetails } from './useConversationDetails'
import { useAgentSessionHome } from './useAgentSessionHome'
import { useTicketWorkThreadGate } from '../../../../facades/ticket-work/hooks'
import { useChannelWorkspaceScope, type ChannelWorkspaceScope } from './useChannelWorkspaceScope'

type WorkspaceProps = { onRouteBack: () => void; scope?: ChannelWorkspaceScope }
export const ChannelWorkspace = (props: WorkspaceProps) => {
  const { t } = useTranslation('channels')
  const { data: channels = [], isPending: channelsPending } = useChannels()
  const route = useChannelWorkspaceScope(channels, props.scope)
  if (route.lockedChannel && !route.isComposeRoute) {
    return <PrivateChannelDoor key={route.lockedChannel.id} entry={route.lockedChannel} />
  }
  if (route.channelId && !route.activeChannel && !route.isComposeRoute) {
    return <QueryState query={route.direct} loadingLabel={t('messageFeed.loading')}
      errorLabel={t('userInfo.conversationUnavailable')}>{() => null}</QueryState>
  }
  return <ChannelWorkspaceContent {...props} channels={channels} channelsPending={channelsPending} route={route} />
}

const ChannelWorkspaceContent = ({ onRouteBack, scope, channels, channelsPending, route }: WorkspaceProps & {
  channels: ChannelRecord[]; channelsPending: boolean; route: ReturnType<typeof useChannelWorkspaceScope>
}) => {
  const { t } = useTranslation('channels')
  const { me, token } = useAuthSession()
  const onSelectAgent = useShellState()?.onSelectAgent
  const {
    activeChannel, channelId, dashboardId, isComposeRoute, location, navigate,
    phoneLayout, redirect, searchParams, threadId, toolId,
  } = route
  // Not `useAgents()`: a global agent is placeable in an ordinary channel, and
  // `GET /api/v1/agents` omits every system-managed row — so Details' Agents,
  // the roster and the @mention typeahead would each have been blind to one
  // that is standing right there. See `useChannelPlaceableAgents`.
  const {
    data: agents = [],
    isPending: agentsPending,
    systemAgentsPending,
  } = useChannelPlaceableAgents()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const { data: allUsers = [] } = useUsers()

  const isPersonalAssistantActiveChannel = isPersonalAssistantChannel(activeChannel)
  const isExternalAgentActiveChannel = isExternalAgentChannel(activeChannel)
  const isGlobalAgentActiveChannel = isGlobalAgentChannel(activeChannel)
  // Function-first identity + conversation starters for the active external
  // agent, sourced from its plugin manifest (null for any other channel).
  const externalAgentIdentity = useExternalAgentIdentity(activeChannel)
  const { agentMap, boundAgents, channelUsers, mentionUsers } = useChannelParticipants(
    activeChannel,
    agents,
    allUsers,
    scope?.agentId,
  )
  // The thread on screen. A channel now holds many threads — its General one
  // and a conversation per piece of work with its agent — so every read that
  // means "the thread being looked at" comes from here rather than from the
  // channel record (docs/plans/2026-09-08-agent-conversations.md). The route
  // names it; a bare channel route is the room's General thread.
  const activeThreadId = threadId ?? activeChannel?.defaultThreadId
  const inConversation = Boolean(scope) || (Boolean(threadId) && threadId !== activeChannel?.defaultThreadId)
  const { data: personalAssistantState, isPending: personalAssistantPending } =
    usePersonalAssistant(isPersonalAssistantActiveChannel)
  // The conversation's own record — its title and the room it lives in — read
  // only when one is open. A General thread is the room and needs no read.
  const conversationQuery = useConversation(inConversation && !scope?.activityOnly ? threadId : undefined)
  const conversationRecord = conversationQuery.data ?? null
  // The agent this conversation is *with*, resolved from the record's id. The
  // placeable-agent list answers for every ordinary and global agent; the
  // Personal Assistant is absent from it (it is system-managed), so its own
  // facade answers for its DM — the same two sources `conversationAgent` uses.
  const conversationThreadAgent = inConversation && conversationRecord
    ? agentMap.get(conversationRecord.agentId)
      ?? (personalAssistantState?.agent?.id === conversationRecord.agentId
        ? personalAssistantState.agent
        : null)
    : null
  // A ticket's work thread is written in only by people who can edit its
  // board (docs/standards/ticket-work.md → "The work thread"); asked only for
  // a conversation that names a ticket.
  const workThreadGate = useTicketWorkThreadGate(threadId, inConversation && Boolean(conversationRecord?.ticket)).data
  const workThread = workThreadGate
    ? {
        messageOutcome: workThreadGate.messageOutcome,
        readOnly: !workThreadGate.viewerCanPost,
        taskTitle: workThreadGate.taskTitle,
        ticketHref: `/projects/${workThreadGate.projectId}/board?task=${encodeURIComponent(workThreadGate.taskId)}`,
      }
    : null
  const conversationHeader = inConversation && conversationRecord
    ? {
        eyebrow: conversationRoomEyebrow(conversationRecord.channel),
        title: conversationDisplayTitle(conversationRecord),
      }
    : null
  // Renaming the open conversation, in its own title: the doorway is a header
  // action, and a rename is an edit of the thing on screen, not a place.
  const titleEdit = useConversationTitleEdit(inConversation ? conversationRecord : null)
  // Who may rename, and what pressing it does. The rule itself lives in
  // `rename-conversation.ts` so the header and this page cannot come to
  // disagree about it, and so it can be pinned without a DOM.
  const conversationRename: ConversationRenameDoorway | null =
    inConversation && conversationRecord && activeChannel
      ? {
          conversation: conversationRecord,
          editing: titleEdit.editing,
          onRename: titleEdit.start,
          viewerCanManageChannel: activeChannel.viewerCanManage,
          viewerUserId: me?.user.id ?? null,
        }
      : null

  const [selectedMessageUser, setSelectedMessageUser] = useState<MessageUserIdentity | null>(null)
  const [selectedMessageAgent, setSelectedMessageAgent] = useState<ChannelAgentParticipant | null>(null)
  // The conversation's corner for the browser miniature, handed to the tool dock.
  const [browserPipSlot, setBrowserPipSlot] = useState<HTMLDivElement | null>(null)

  const isPersonalAssistantConversation = isPersonalAssistantActiveChannel
  const isConversationSurface =
    Boolean(scope) || activeChannel?.type === 'dm' || isPersonalAssistantConversation
  const personalAssistantAgent =
    personalAssistantState?.agent ?? boundAgents[0] ?? null
  // In Classic an agent DM lists its conversations as a column when the page
  // has room beside the conversation, and as its first tab when it has not; in
  // Tree the Channels menu lists them and the page draws neither.
  const conversationsColumn = useConversationsColumnFit()
  const navigationStyle = useNavigationStyle()
  const {
    agentsTabAvailable,
    conversationAgent,
    conversationsColumnShown,
    conversationsInSidebar,
    conversationsTabAvailable,
    triggersTabAvailable,
    setActiveTab,
    todosTabAvailable,
    visibleActiveTab,
  } = useChannelTab({
    messagesOnly: Boolean(scope?.wireframeContext || scope?.messagesOnly),
    activeChannel,
    boundAgents,
    conversationsColumnFits: conversationsColumn.fits,
    isConversationSurface,
    isOrganizationAdmin,
    isPersonalAssistantConversation,
    navigationStyle,
    threadRoute: Boolean(threadId),
    participantsSettled: areConversationParticipantsSettled({
      agentsPending,
      channelsPending,
      isPersonalAssistantConversation,
      personalAssistantPending,
      systemAgentsPending,
    }),
    personalAssistantAgent,
  })
  // An agent DM's conversations, for its column or its Conversations section.
  const dmConversations = activeChannel?.type === 'dm' && conversationAgent
    ? { activeThreadId: threadId ?? null, agent: conversationAgent, channelId: activeChannel.id }
    : null
  const sessionHome = useAgentSessionHome({
    activeChannel,
    conversationAgent,
    holdsConversations: conversationsColumnShown || conversationsTabAvailable || conversationsInSidebar,
    threadRoute: Boolean(threadId),
  })
  const {
    chatToolAgents,
    closeTool,
    openTool,
    openToolScreen,
    routeTool,
    selectChatToolAgent,
    selectedAgent,
    selfBrowser,
    toggleTool,
  } = useChannelChatTools({
    onRouteBack,
    activeChannel,
    boundAgents,
    conversationAgent,
    conversationThreadAgent,
    inConversation,
    navigate,
    phoneLayout,
    selfConversation: isSelfConversation(activeChannel, me?.user.id ?? null),
    toolId,
  })
  const titleFavorite = useChannelTitleFavorite({ activeChannel, personalAssistantAgent })
  const openRoute = (path: string) => { void navigate(path) }
  const callEligible =
    !isPersonalAssistantConversation && channelUsers.length >= 2

  const {
    activeCall,
    callActionError,
    callActionPending,
    callStarting,
    callerDialogCall,
    onCallButton: onProviderCallButton,
    onCloseCallerDialog,
    onCloseStartCallFailure,
    onFinishCall,
    startCallFailureCode,
  } = useChannelCall({
    activeChannel,
    callEligible,
  })

  // An agent conversation answers the existing call control with a live voice
  // call. A shared room's General thread retains its provider-linked meeting.
  const voiceCall = usePersonalAssistantCall()
  const voiceTarget = isPersonalAssistantConversation || !activeThreadId
    ? null : (inConversation && conversationThreadAgent
      ? { agentId: conversationThreadAgent.id, threadId: activeThreadId }
      : activeChannel?.type === 'dm' && conversationAgent
        ? { agentId: conversationAgent.id, threadId: activeThreadId }
        : null)
  const agentCallable = Boolean(isPersonalAssistantConversation || voiceTarget)
  // Only an agent conversation offers a voice call, so only one asks.
  const voiceCapability = useVoiceCapability({ enabled: agentCallable })
  const voiceCallSupported = agentCallable && voiceCapability.data?.available === true
  const [voiceDialogOpen, setVoiceDialogOpen] = useState(false)
  const onCallButton = () => {
    if (!voiceCallSupported) {
      onProviderCallButton()
      return
    }
    setVoiceDialogOpen(true)
    if (!voiceCall.isActive) void voiceCall.start(voiceTarget ?? undefined)
  }

  const messageSurface = useChannelMessageSurface({
    wireframeContext: scope?.wireframeContext,
    activeChannel,
    activeThreadId,
    agents,
    boundAgents,
    channelId,
    channels,
    channelUsers,
    currentUserId: me?.user.id,
    mentionUsers,
    inConversation,
    isComposeRoute,
    isExternalAgentActiveChannel,
    isGlobalAgentActiveChannel,
    isPersonalAssistantConversation,
    location,
    phoneLayout,
    redirect,
    routeTool,
    searchParams,
    cancelConversationRename: titleEdit.cancel,
    firstMessage: sessionHome,
    setSelectedMessageAgent,
    setSelectedMessageUser,
    threadId,
    visibleActiveTab,
  })
  // In a conversation the message reaches exactly one agent — that is what a
  // conversation is — so the placeholder names it rather than the room. While a
  // run works the surface says what a message does to it (`useFeedSteering`).
  const dmDisplayName = resolveUserDmLabel(activeChannel, allUsers, me?.user)
  const composePlaceholder = scope?.placeholder ?? (inConversation && conversationThreadAgent
    ? t('channels.messageRecipient', { recipient: conversationThreadAgent.name })
    : isPersonalAssistantConversation
      ? t('channels.messagePersonalAssistant')
      : activeChannel?.type === 'dm'
        ? t('channels.messageRecipient', { recipient: dmDisplayName ?? activeChannel.label })
        : t('channels.messageRoom', { channel: activeChannel?.label ?? t('channels.channelFallback') }))

  // A conversation's Details: the pushed screen on `single`, a sheet on
  // `split`, and the header's two doorways into it.
  const details = useConversationDetails({
    onClose: onRouteBack,
    activeChannel,
    agents,
    allUsers,
    boundAgents,
    channelUsers,
    chatToolAgents,
    currentUserId: me?.user.id ?? '',
    isPersonalAssistantConversation,
    onOpenTool: openToolScreen,
    selfBrowser,
    threadId: activeThreadId ?? null,
  })
  if (!me) {
    return null
  }
  // A research brief opened here comes back to the thread on screen.
  const researchOrigin = activeChannel && activeThreadId
    ? { channelId: activeChannel.id, kind: 'thread' as const, threadId: activeThreadId }
    : null

  return (
    <ResearchBriefHost origin={researchOrigin}>
      {/* The leaving thread panel slides past the right edge, so the row clips
          for the length of that move — permanently would cut off the composer's
          own popovers. */}
      <section
        className={[
          'relative flex h-full min-h-0',
          messageSurface.replyThread.isClosing ? 'overflow-hidden' : '',
        ].join(' ')}
      >
        {/* The width the conversations column and the conversation share: what
            `useConversationsColumnFit` measures, beside any panel on the right.
            The column itself stands inside the surface, below its header. */}
        <div className={scope && (routeTool || messageSurface.replyThread.openRootMessageId)
          ? 'hidden' : 'flex min-h-0 min-w-0 flex-1'} ref={conversationsColumn.ref}>
          {details.screen ?? <ChannelConversationSurface
            packageEditor={Boolean(scope?.wireframeContext)} messagesOnly={Boolean(scope?.messagesOnly)}
            header={scope?.header([...chatToolHeaderActions({
              agents: chatToolAgents, hideConversations: true, onOpenTool: openToolScreen, single: true, t,
            }), ...agentPageHeaderActions({
              // A wireframe's editing conversation shows only its messages.
              agent: scope?.wireframeContext ? null : conversationAgent, onOpen: openRoute, t,
            })])}
            emptyState={scope?.emptyState}
            sessionHome={sessionHome}
            conversationsColumn={conversationsColumnShown && dmConversations ? dmConversations : null}
            conversationsTab={conversationsTabAvailable && dmConversations ? dmConversations : null}
            activeCall={activeCall}
            activeChannel={activeChannel}
            activeThreadId={activeThreadId ?? null}
            conversation={conversationHeader}
            agentMap={agentMap}
            boundAgents={boundAgents}
            callEligible={callEligible}
            callStarting={callStarting}
            voiceCallActive={voiceCall.isActive}
            voiceCallSupported={voiceCallSupported}
            channelLiveness={messageSurface.channelLiveness}
            channelUsers={channelUsers}
            personalAssistantPresences={activeChannel?.personalAssistantPresences ?? []}
            chatDrop={messageSurface.chatDrop}
            composePlaceholder={composePlaceholder}
            composer={messageSurface.composer}
            agentsTabAvailable={agentsTabAvailable}
            onOpenRoute={openRoute}
            chatToolAgents={chatToolAgents}
            browserPipSlot={setBrowserPipSlot}
            selfBrowser={selfBrowser}
            conversationAgent={conversationAgent}
            conversationRename={conversationRename}
            documentSessions={messageSurface.documentSessions}
            documentStore={messageSurface.documentStore}
            executorLauncher={messageSurface.executorLauncher}
            kelpieControl={messageSurface.kelpieComposer.button}
            externalAgentIdentity={externalAgentIdentity}
            feedItems={messageSurface.feedItems}
            feedScroll={messageSurface.feedScroll}
            messageHistory={{
              initialQuery: messageSurface.messagesQuery,
              hasOlder: Boolean(messageSurface.hasOlderThreadMessages),
              isLoadingOlder: messageSurface.isLoadingOlderThreadMessages,
              olderLoadFailed: messageSurface.olderThreadMessagesFailed,
              retryOlder: messageSurface.feedScroll.loadOlder,
            }}
            isConversationSurface={isConversationSurface}
            isExternalAgentConversation={isExternalAgentActiveChannel}
            triggersTabAvailable={triggersTabAvailable}
            todosTabAvailable={todosTabAvailable}
            workThread={workThread}
            isPersonalAssistantConversation={isPersonalAssistantConversation}
            joinPending={messageSurface.joinChannel.isPending}
            mentionEntities={messageSurface.mentionEntities}
            messageActions={messageSurface.messageActions}
            me={me}
            pendingMessages={messageSurface.pendingMessages}
            renderContent={messageSurface.renderContent}
            replyThread={messageSurface.replyThread}
            search={messageSurface.search}
            shareRestricted={messageSurface.shareRestricted}
            titleFavorite={titleFavorite}
            token={token}
            visibleActiveTab={visibleActiveTab}
            onCallButton={onCallButton}
            onCreateAgent={() => void navigate('/admin/agents/new', {
              state: { returnTo: `${location.pathname}${location.search}` },
            })}
            onJoin={() => {
              if (activeChannel) messageSurface.joinChannel.mutate({ channelId: activeChannel.id })
            }}
            onOpenChatTool={openToolScreen}
            onOpenDetails={details.openDetails}
            onOpenMembers={details.openMembers}
            onSelectMessageAgent={setSelectedMessageAgent}
            onSelectMessageUser={setSelectedMessageUser}
            onToggleSearch={messageSurface.search.toggleSearch}
            setActiveTab={setActiveTab}
          />}
        </div>

        <ChannelOverlays
          composerDialogs={<>{messageSurface.executorLauncher.dialog}{messageSurface.kelpieComposer.dialog}</>}
          detailsSheet={details.sheet}
          chatToolDock={selectedAgent || selfBrowser ? {
            allowCookieImport: !activeChannel?.dashboardId, embedded: Boolean(scope),
            activeChannelId: activeChannel?.id ?? null, activeThreadId: activeThreadId ?? null,
            agents: chatToolAgents, hideConversations: Boolean(scope) || activeChannel?.type === 'dm',
            onClose: closeTool, onSelectAgent: selectChatToolAgent, onToggle: toggleTool,
            openTool: scope ? routeTool : openTool,
            otherPanelOpen: Boolean(messageSurface.replyThread.openRootMessageId) || Boolean(dashboardId),
            routed: routeTool !== null, selectedAgent, selfBrowser, threadId: messageSurface.browserThreadId ?? null,
            agentWorking: messageSurface.pendingMessages.length > 0, pipSlot: scope ? null : browserPipSlot,
          } : null}
          dashboardId={dashboardId}
          activeCall={activeCall}
          activeChannel={activeChannel}
          activeThreadId={activeThreadId ?? null}
          agentMap={agentMap}
          agents={agents}
          allUsers={allUsers}
          channelUsers={channelUsers}
          callerCallActionError={callActionError}
          callerCallActionPending={callActionPending}
          callerDialogCall={callerDialogCall}
          voiceCall={{
            onClose: () => setVoiceDialogOpen(false),
            onEnd: () => {
              void voiceCall.end().then(() => setVoiceDialogOpen(false))
            },
            onRetry: () => {
              void voiceCall.start(voiceTarget ?? undefined)
            },
            onToggleMute: () => voiceCall.setMuted(!voiceCall.state.muted),
            open: voiceDialogOpen,
            state: voiceCall.state,
          }}
          startCallFailureCode={startCallFailureCode}
          hasRespondingAgent={messageSurface.hasRespondingAgent}
          isExternalAgentConversation={isExternalAgentActiveChannel}
          isPersonalAssistantConversation={isPersonalAssistantConversation}
          me={me}
          mentionEntities={messageSurface.mentionEntities}
          oversizePaste={messageSurface.oversizePaste}
          pendingMessages={messageSurface.pendingMessages}
          renderContent={messageSurface.renderContent}
          replyThread={messageSurface.replyThread}
          selectedMessageAgent={selectedMessageAgent}
          selectedMessageUser={selectedMessageUser}
          threadMessages={messageSurface.threadMessages}
          threadMessageHistory={{
            hasOlder: Boolean(messageSurface.hasOlderThreadMessages),
            isLoadingOlder: messageSurface.isLoadingOlderThreadMessages,
            olderLoadFailed: messageSurface.olderThreadMessagesFailed,
            retryOlder: messageSurface.feedScroll.loadOlder,
          }}
          threadMessageLoader={{
            failed: messageSurface.olderThreadMessagesFailed,
            hasMore: Boolean(messageSurface.hasOlderThreadMessages),
            isLoading: messageSurface.isLoadingOlderThreadMessages,
            itemCount: messageSurface.threadMessages.length,
            loadMore: () => messageSurface.fetchOlderThreadMessages({ cancelRefetch: false }),
            pageCount: messageSurface.threadMessagePageCount,
          }}
          threadPendingMessages={messageSurface.threadPendingMessages}
          token={token}
          onCancelOversizePaste={() => messageSurface.setOversizePaste(null)}
          onCloseSelectedAgent={() => setSelectedMessageAgent(null)}
          onCloseSelectedUser={() => setSelectedMessageUser(null)}
          onInsertTrimmed={(trimmed) => {
            messageSurface.setOversizePaste(null)
            messageSurface.composer.mentionRef.current?.insertText(trimmed)
          }}
          onCloseCallerDialog={onCloseCallerDialog}
          onCloseStartCallFailure={onCloseStartCallFailure}
          onFinishCall={onFinishCall}
          onOpenAgentActivity={onSelectAgent ? (agentId) => {
            setSelectedMessageAgent(null)
            onSelectAgent(agentId)
          } : undefined}
          onSendAsFile={scope?.wireframeContext ? undefined : messageSurface.composer.sendAsFile}
        />
        {!scope ? <Outlet /> : null}
      </section>
    </ResearchBriefHost>
  )
}
