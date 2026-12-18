import { userDisplayLabel } from '../../../../lib/user-display-label'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Suspense, useEffect, type ReactNode } from 'react'
import { lazyDoorway, preloadWhenIdle } from '../../../../hooks/lazy-doorway'
import { useOpenedOnce } from '../../../../hooks/useOpenedOnce'
import type { ChatToolDockProps } from '../tool-rail/ChatToolDock'
import { LazyChatToolDock } from '../tool-rail/LazyChatToolDock'

import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import type {
  AgentRecord,
  CallRecord,
  ChannelRecord,
  MeResponse,
  ThreadMessageRecord,
  UserRecord,
} from '../../../../lib/api-client'
import type { MentionEntity } from '../../../shared/MentionInput'
import { dashboardCloseTarget } from './dashboard-close-target'
import type { VoiceCallOverlay } from './ChannelCallDialogs'
import { LazyThreadReplyPanel, preloadThreadReplyPanel } from '../thread-panel/LazyThreadReplyPanel'
import type { ChannelAgentParticipant, MessageUserIdentity } from '../channel-participants'
import type { PendingStreamMessage } from '../../../../facades/threads/thinking'
import type { MessageHistoryStatus } from '../ChannelMessageFeed'
import type { OlderContentLoader } from '../../../../hooks/useStickToBottom'
import type { useReplyThread } from '../useReplyThread'

// What opens over a conversation stays out of its first download
// (docs/standards/admin/first-load.md).
const ChannelCallDialogs = lazyDoorway(() =>
  import('./ChannelCallDialogs').then((module) => module.ChannelCallDialogs))
const ChannelInfoDrawers = lazyDoorway(() =>
  import('./ChannelInfoDrawers').then((module) => module.ChannelInfoDrawers))
const DashboardWorkspacePanel = lazyDoorway(() =>
  import('../../dashboards/DashboardWorkspacePanel').then((module) => module.DashboardWorkspacePanel))
const OversizePasteDialog = lazyDoorway(() =>
  import('../../../shared/OversizePasteDialog').then((module) => module.OversizePasteDialog))

interface ChannelOverlaysProps {
  chatToolDock?: ChatToolDockProps | null
  replyNotice: ReactNode
  composerDialogs?: ReactNode
  detailsSheet?: ReactNode
  dashboardId?: string
  activeCall: CallRecord | null | undefined
  activeChannel: ChannelRecord | null
  agentMap: Map<string, AgentRecord>
  agents: AgentRecord[]
  allUsers: UserRecord[]
  /** The thread on screen; the agent drawer feeds and posts into it. */
  activeThreadId: string | null
  channelUsers: UserRecord[]
  callerCallActionError: unknown
  callerCallActionPending: boolean
  callerDialogCall: CallRecord | null
  voiceCall: VoiceCallOverlay
  hasRespondingAgent: boolean
  isExternalAgentConversation: boolean
  isPersonalAssistantConversation: boolean
  me: MeResponse
  mentionEntities: MentionEntity[]
  oversizePaste: string | null
  pendingMessages: PendingStreamMessage[]
  renderContent: (text: string) => ReactNode
  replyThread: ReturnType<typeof useReplyThread>
  selectedMessageAgent: ChannelAgentParticipant | null
  selectedMessageUser: MessageUserIdentity | null
  startCallFailureCode: string | undefined
  threadMessages: ThreadMessageRecord[]
  threadMessageHistory: MessageHistoryStatus
  threadMessageLoader: OlderContentLoader
  // Runs whose reply lands in the open reply thread, so the panel renders their
  // bubble instead of the channel feed.
  threadPendingMessages: PendingStreamMessage[]
  token: string | null
  onCancelOversizePaste: () => void
  onCloseSelectedAgent: () => void
  onCloseSelectedUser: () => void
  onInsertTrimmed: (trimmed: string) => void
  onCloseCallerDialog: () => void
  onCloseStartCallFailure: () => void
  onFinishCall: () => void
  /** Absent outside the work shell, which is what opens an agent's activity. */
  onOpenAgentActivity?: (agentId: string) => void
  onSendAsFile?: (text: string) => Promise<void>
}

/**
 * Everything that layers over the channel conversation: the reply-thread panel,
 * the oversize-paste prompt, the call caller dialog and the agent/user info
 * drawers. The conversation's Details are not here: they are routes, drawn by
 * `useConversationDetails`.
 *
 * Extracted from `ChannelsPage` alongside `ChannelInfoDrawers` for the same
 * reason — the page composes ~15 hooks and was past the 500-line cap. This is
 * the cohesive half: none of it reads the message feed, so it takes values and
 * callbacks and renders. The only state it keeps is which of its surfaces
 * have been opened, because their code loads when one first is.
 */
export const ChannelOverlays = ({
  chatToolDock,
  replyNotice,
  composerDialogs,
  detailsSheet,
  dashboardId,
  activeCall,
  activeChannel,
  activeThreadId,
  agentMap,
  agents,
  allUsers,
  channelUsers,
  callerCallActionError,
  callerCallActionPending,
  callerDialogCall,
  voiceCall,
  hasRespondingAgent,
  isExternalAgentConversation,
  isPersonalAssistantConversation,
  me,
  mentionEntities,
  oversizePaste,
  pendingMessages,
  renderContent,
  replyThread,
  selectedMessageAgent,
  selectedMessageUser,
  startCallFailureCode,
  threadMessages,
  threadMessageHistory,
  threadMessageLoader,
  threadPendingMessages,
  token,
  onCancelOversizePaste,
  onCloseSelectedAgent,
  onCloseSelectedUser,
  onInsertTrimmed,
  onCloseCallerDialog,
  onCloseStartCallFailure,
  onFinishCall,
  onOpenAgentActivity,
  onSendAsFile,
}: ChannelOverlaysProps) => {
  const navigate = useOpenRoute()
  // These surfaces are opened by controls this layer does not draw — the
  // header's call button, a name or a picture in the feed, a message's reply
  // control — so there is no trigger here to preload them from. Their code is
  // fetched once the conversation is up and the browser is idle instead. A
  // press that beats that loads it then, and the surface opens when it lands:
  // what is open is state above this layer, so nothing is dropped.
  useEffect(() => {
    preloadWhenIdle(ChannelCallDialogs, ChannelInfoDrawers, { preload: preloadThreadReplyPanel })
  }, [])
  // A call already under way is one press from its dialog, with no request in
  // between to wait behind: its code does not wait for idle.
  const callUnderWay = Boolean(activeCall) || voiceCall.state.phase !== 'idle'
  useEffect(() => {
    if (callUnderWay) ChannelCallDialogs.preload()
  }, [callUnderWay])
  // In the tree from their first opening onwards, where they used to be from
  // the start: the dialogs play their close motion, and a drawer keeps its
  // composer's uploads and its unsent state between two openings.
  const callDialogsOpened = useOpenedOnce(
    Boolean(callerDialogCall) || voiceCall.open || Boolean(startCallFailureCode),
  )
  const infoDrawersOpened = useOpenedOnce(Boolean(selectedMessageAgent ?? selectedMessageUser))
  const closeDashboard = () => {
    if (activeChannel) {
      // Only a conversation is named in the destination: closing a dashboard
      // presented in a room's General thread returns to the room, exactly as
      // it always has.
      void navigate(dashboardCloseTarget(
        activeChannel.id,
        activeThreadId !== null && activeThreadId !== activeChannel.defaultThreadId
          ? activeThreadId
          : null,
      ))
    }
  }

  return (
  <>
    {replyThread.openRootMessageId && activeChannel ? (
      <LazyThreadReplyPanel postingNotice={replyNotice}
        key={`${replyThread.activeThreadId}:${replyThread.openRootMessageId}`}
        activeChannel={activeChannel}
        agentMap={agentMap}
        channelUsers={channelUsers}
        hasRespondingAgent={hasRespondingAgent}
        isExternalAgentConversation={isExternalAgentConversation}
        isPersonalAssistantConversation={isPersonalAssistantConversation}
        meAvatar={{
          avatarUrl: me.user.avatarUrl,
          avatarAttachmentId: me.user.avatarAttachmentId,
        }}
        meDisplayName={userDisplayLabel(me.user.displayName)}
        meUserId={me.user.id}
        mentionEntities={mentionEntities}
        conversationPendingMessages={pendingMessages}
        pendingMessages={threadPendingMessages}
        renderContent={renderContent}
        thread={replyThread}
        token={token}
      />
    ) : null}

    {dashboardId && activeChannel ? (
      <Suspense fallback={null}>
        <DashboardWorkspacePanel dashboardId={dashboardId} onClose={closeDashboard} />
      </Suspense>
    ) : null}

    {oversizePaste !== null ? (
      <Suspense fallback={null}>
        <OversizePasteDialog
          limit={CHAT_MESSAGE_MAX_CHARS}
          onCancel={onCancelOversizePaste}
          onInsertTrimmed={onInsertTrimmed}
          onSendAsFile={onSendAsFile}
          open
          pastedText={oversizePaste}
        />
      </Suspense>
    ) : null}

    {callDialogsOpened ? (
      <Suspense fallback={null}>
        <ChannelCallDialogs
          activeCall={activeCall}
          activeChannel={activeChannel}
          callerCallActionError={callerCallActionError}
          callerCallActionPending={callerCallActionPending}
          callerDialogCall={callerDialogCall}
          canManageCallSettings={
            me.user.roleIds.includes('owner') || me.user.roleIds.includes('admin')
          }
          startCallFailureCode={startCallFailureCode}
          voiceCall={voiceCall}
          onCloseCallerDialog={onCloseCallerDialog}
          onCloseStartCallFailure={onCloseStartCallFailure}
          onFinishCall={onFinishCall}
        />
      </Suspense>
    ) : null}

    {chatToolDock ? <LazyChatToolDock {...chatToolDock} /> : null}
    {detailsSheet}
    {composerDialogs}
    {infoDrawersOpened ? (
      <Suspense fallback={null}>
        <ChannelInfoDrawers
          activeChannel={activeChannel}
          activeThreadId={activeThreadId}
          agents={agents}
          allUsers={allUsers}
          me={me}
          mentionEntities={mentionEntities}
          pendingMessages={pendingMessages}
          renderContent={renderContent}
          selectedMessageAgent={selectedMessageAgent}
          selectedMessageUser={selectedMessageUser}
          threadMessages={threadMessages}
          threadMessageHistory={threadMessageHistory}
          threadMessageLoader={threadMessageLoader}
          token={token}
          onCloseAgent={onCloseSelectedAgent}
          onCloseUser={onCloseSelectedUser}
          onOpenActivity={onOpenAgentActivity}
        />
      </Suspense>
    ) : null}
  </>
  )
}
