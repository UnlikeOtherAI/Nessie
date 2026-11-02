import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { channelRoomControls } from '../channel-room-controls'
import { ConversationDetails } from '../details/ConversationDetails'
import { detailsPath } from '../details/details-sections'
import { availableChatTools, type ChatToolId } from '../tool-rail/chat-tools'
import type { AgentRecord, ChannelRecord, UserRecord } from '../../../../lib/api-client'
import { getConversationRoute, isConversationDetailsRoute } from '../../../../lib/conversation-navigation'
import { usePhoneLayout } from '../../../../navigation/mobile-shell'

type ConversationDetailsInput = {
  onClose: () => void
  activeChannel: ChannelRecord | null
  /** Every agent that may be placed in a channel. */
  agents: AgentRecord[]
  allUsers: UserRecord[]
  boundAgents: AgentRecord[]
  channelUsers: UserRecord[]
  chatToolAgents: readonly AgentRecord[]
  currentUserId: string
  isPersonalAssistantConversation: boolean
  onOpenTool: (tool: ChatToolId) => void
  /** The viewer's conversation with themselves: its tools are their own Browser. */
  selfBrowser?: boolean
  threadId: string | null
}

type ConversationDetailsHost = {
  /** The header's gear: Details at General. */
  openDetails: () => void
  /** The header's Members count: Details at People. */
  openMembers: () => void
  /** On `split`, the sheet the page mounts beside the conversation. */
  sheet: ReactNode
  /** On `single`, on a Details route, the screen drawn in place of the conversation. */
  screen: ReactNode
}

/**
 * The Channels page's half of a conversation's Details: the doorways the
 * header calls and where the panel stands on each layout. Details' doorways
 * are its routes, so opening it is a navigation (the conversation's own
 * `?tab=` rides along); closing it is the route's own Back, which only the
 * page can reach — the navigation controller lives in the shell.
 */
export const useConversationDetails = ({
  onClose,
  activeChannel,
  agents,
  allUsers,
  boundAgents,
  channelUsers,
  chatToolAgents,
  currentUserId,
  isPersonalAssistantConversation,
  onOpenTool,
  selfBrowser = false,
  threadId,
}: ConversationDetailsInput): ConversationDetailsHost => {
  const location = useLocation()
  const navigate = useOpenRoute()
  const phoneLayout = usePhoneLayout()
  const canOpen = channelRoomControls({ activeChannel, isPersonalAssistantConversation }).canOpenDetails

  const details = activeChannel && canOpen ? (
    <ConversationDetails
      agentTools={availableChatTools(chatToolAgents, activeChannel.type === 'dm', selfBrowser)}
      agents={agents}
      allUsers={allUsers}
      boundAgents={boundAgents}
      channel={activeChannel}
      channelUsers={channelUsers}
      currentUserId={currentUserId}
      onClose={onClose}
      onOpenTool={onOpenTool}
      personalAssistantPresences={activeChannel.personalAssistantPresences ?? []}
      threadId={threadId}
    />
  ) : null
  const route = getConversationRoute(location.pathname)
  const onDetailsRoute = isConversationDetailsRoute(route)

  return {
    openDetails: () => {
      if (activeChannel) void navigate(detailsPath(activeChannel.id, 'general', location.search, route?.threadId))
    },
    openMembers: () => {
      if (activeChannel) void navigate(detailsPath(activeChannel.id, 'people', location.search, route?.threadId))
    },
    screen: phoneLayout && onDetailsRoute ? details : null,
    sheet: phoneLayout ? null : details,
  }
}
