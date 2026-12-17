import { ChannelHeader } from '../ChannelHeader'
import { useConversationReminders } from '../../../../facades/threads/reminders'
import type { ChannelConversationSurfaceProps } from './ChannelConversationSurface'
import { useConversationMoveDoorway } from './useConversationMoveDoorway'

/**
 * The channel header, its current-thread reminder doorway (one read) and the
 * move of what reports into the conversation (`useConversationMoveDoorway`).
 */
export const ConversationSurfaceHeader = ({ surface }: { surface: ChannelConversationSurfaceProps }) => {
  const reminders = useConversationReminders(surface.activeThreadId,
    Boolean(surface.activeChannel && !surface.activeChannel.systemChannelType))
  const conversationMove = useConversationMoveDoorway({
    activeChannel: surface.activeChannel,
    activeThreadId: surface.activeThreadId,
    conversationAgent: surface.conversationAgent,
    onOpenRoute: surface.onOpenRoute,
  })
  return <ChannelHeader
    activeCall={Boolean(surface.activeCall)}
    activeChannel={surface.activeChannel}
    hideConversations={surface.activeChannel?.type === 'dm'}
    boundAgents={surface.boundAgents}
    callEligible={surface.callEligible}
    callMeetingUri={surface.activeCall?.meetingUri}
    callStarting={surface.callStarting}
    voiceCallActive={surface.voiceCallActive}
    voiceCallSupported={surface.voiceCallSupported}
    channelUsers={surface.channelUsers}
    conversation={surface.conversation}
    externalAgentIdentity={surface.externalAgentIdentity}
    isExternalAgentConversation={surface.isExternalAgentConversation}
    isPersonalAssistantConversation={surface.isPersonalAssistantConversation}
    personalAssistantPresenceCount={surface.personalAssistantPresences.length}
    joinPending={surface.joinPending}
    searchOpen={surface.search.searchOpen}
    titleFavorite={surface.titleFavorite}
    chatToolAgents={surface.chatToolAgents}
    selfBrowser={surface.selfBrowser}
    conversationRename={surface.conversationRename}
    conversationMove={conversationMove}
    conversationAgent={surface.conversationAgent}
    onOpenRoute={surface.onOpenRoute}
    hasPendingReminders={Boolean(reminders.data?.pages.some((page) => page.reminders.length || page.nextCursor))}
    onCallButton={surface.onCallButton}
    onOpenChatTool={surface.onOpenChatTool}
    onJoin={surface.onJoin}
    onOpenDetails={surface.onOpenDetails}
    onOpenMembers={surface.onOpenMembers}
    onToggleSearch={surface.onToggleSearch}
  />
}
