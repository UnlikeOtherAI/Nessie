import { userDisplayLabel } from '../../../../lib/user-display-label'
import type { ComponentProps, ReactNode } from 'react'
import { ChatToolDock } from '../tool-rail/ChatToolDock'
import { useNavigate } from 'react-router-dom'
import { CHAT_MESSAGE_MAX_CHARS, type AgentConversationRecord } from '@nessie/schemas'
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
import { OversizePasteDialog } from '../../../shared/OversizePasteDialog'
import {
  CallerCallDialog,
  StartCallFailureDialog,
} from '../CallerCallDialog'
import VoiceCallDialog from '../VoiceCallDialog'
import { RenameConversationDialog } from '../RenameConversationDialog'
import type { VoiceCallState } from '../../../../facades/voice/voice-call-client'
import { DashboardWorkspacePanel } from '../../dashboards/DashboardWorkspacePanel'

/** What the page hands the overlay layer to render a live voice call. */
type VoiceCallOverlay = {
  onClose: () => void
  onEnd: () => void
  onRetry: () => void
  onToggleMute: () => void
  open: boolean
  state: VoiceCallState
}
import { ThreadReplyPanel } from '../thread-panel/ThreadReplyPanel'
import type { ChannelAgentParticipant, MessageUserIdentity } from '../channel-participants'
import type { PendingStreamMessage } from '../../../../facades/threads/thinking'
import type { MessageHistoryStatus } from '../ChannelMessageFeed'
import type { OlderContentLoader } from '../../../../hooks/useStickToBottom'
import { ChannelInfoDrawers } from './ChannelInfoDrawers'
import type { useReplyThread } from '../useReplyThread'

interface ChannelOverlaysProps {
  chatToolDock?: ComponentProps<typeof ChatToolDock> | null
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
  /**
   * Renaming the open conversation: the record the header is naming, and the
   * open state of the dialog that edits it. Null record on a room's General
   * thread, which has no conversation to rename.
   */
  renameConversation: {
    conversation: AgentConversationRecord | null
    onClose: () => void
    open: boolean
  }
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
  onOpenAgentActivity: (agentId: string) => void
  onSendAsFile: (text: string) => Promise<void>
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
 * callbacks and renders, with no state of its own.
 */
export const ChannelOverlays = ({
  chatToolDock,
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
  renameConversation,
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
  const navigate = useNavigate()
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
      <ThreadReplyPanel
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
      <DashboardWorkspacePanel dashboardId={dashboardId} onClose={closeDashboard} />
    ) : null}

    <RenameConversationDialog
      conversation={renameConversation.conversation}
      onClose={renameConversation.onClose}
      open={renameConversation.open}
    />

    <OversizePasteDialog
      limit={CHAT_MESSAGE_MAX_CHARS}
      onCancel={onCancelOversizePaste}
      onInsertTrimmed={onInsertTrimmed}
      onSendAsFile={onSendAsFile}
      open={oversizePaste !== null}
      pastedText={oversizePaste ?? ''}
    />

    {callerDialogCall && activeChannel ? (
      <CallerCallDialog
        actionError={callerCallActionError}
        actionPending={callerCallActionPending}
        canManageCallSettings={
          me.user.roleIds.includes('owner') || me.user.roleIds.includes('admin')
        }
        call={callerDialogCall}
        channelLabel={callerDialogCall.channelName}
        onCancel={onFinishCall}
        onClose={onCloseCallerDialog}
        onEnd={onFinishCall}
      />
    ) : null}

    <VoiceCallDialog
      onClose={voiceCall.onClose}
      onEnd={voiceCall.onEnd}
      onRetry={voiceCall.onRetry}
      onToggleMute={voiceCall.onToggleMute}
      open={voiceCall.open}
      state={voiceCall.state}
    />

    <StartCallFailureDialog
      code={startCallFailureCode}
      existingCall={activeCall}
      onClose={onCloseStartCallFailure}
      open={Boolean(startCallFailureCode)}
    />

    {chatToolDock ? <ChatToolDock {...chatToolDock} /> : null}
    {detailsSheet}
    {composerDialogs}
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
  </>
  )
}
