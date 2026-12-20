import { ChannelHeader } from '../ChannelHeader'
import { shouldPollConversationReminders, useConversationReminders } from '../../../../facades/threads/reminders'
import type { ConversationMoveDoorway } from '../move-conversation-updates'
import type { ChannelConversationSurfaceProps } from './ChannelConversationSurface'

/**
 * The channel header, its current-thread reminder doorway (one read) and the
 * move of what reports into the conversation, whose one instance the surface
 * shares with the Triggers tab (`useConversationMoveDoorway`).
 */
export const ConversationSurfaceHeader = ({ conversationMove, surface }: {
  conversationMove: ConversationMoveDoorway | null
  surface: ChannelConversationSurfaceProps
}) => {
  const reminders = useConversationReminders(
    surface.activeThreadId,
    shouldPollConversationReminders({
      activeChannel: surface.activeChannel,
      activeThreadId: surface.activeThreadId,
      inSessionHome: Boolean(surface.sessionHome),
    }),
  )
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
