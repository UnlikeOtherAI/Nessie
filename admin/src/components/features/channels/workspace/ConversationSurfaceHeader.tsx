import { ChannelHeader } from '../ChannelHeader'
import { useConversationReminders } from '../../../../facades/threads/reminders'
import type { ChannelConversationSurfaceProps } from './ChannelConversationSurface'

/** The channel header and its current-thread reminder doorway share one read. */
export const ConversationSurfaceHeader = ({ surface }: { surface: ChannelConversationSurfaceProps }) => {
  const reminders = useConversationReminders(surface.activeThreadId,
    Boolean(surface.activeChannel && !surface.activeChannel.systemChannelType))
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
    viewerUser={surface.me.user}
    chatToolAgents={surface.chatToolAgents}
    selfBrowser={surface.selfBrowser}
    conversationRename={surface.conversationRename}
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
