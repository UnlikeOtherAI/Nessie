import { useCallback, useMemo } from 'react'
import { useLocation, type NavigateOptions, type To } from 'react-router-dom'

import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import {
  parseOpenChatTool,
  resolveChatToolAgents,
  SELF_CHAT_TOOL_KEY,
  writeOpenChatTool,
  type ChatToolId,
} from '../tool-rail/chat-tools'
import { useChatToolAgent } from '../tool-rail/useChatToolAgent'
import { useChatToolRail } from '../tool-rail/useChatToolRail'
import { channelConversationPath } from '../../../../lib/channel-route'

type ChannelChatToolsInput = {
  activeChannel: ChannelRecord | null
  boundAgents: AgentRecord[]
  conversationAgent: AgentRecord | null
  conversationThreadAgent: AgentRecord | null
  inConversation: boolean
  navigate: (to: To, options?: NavigateOptions) => void | Promise<void>
  onRouteBack: () => void
  phoneLayout: boolean
  /** The open DM is the viewer's conversation with themselves (`isSelfConversation`). */
  selfConversation: boolean
  threadId?: string
  toolId: string | undefined
}

/**
 * Resolves the agents whose tools belong beside the open conversation and owns
 * the rail's per-agent preference. The page keeps the surrounding room state;
 * this hook keeps tool selection and its route doorway together.
 */
export const useChannelChatTools = ({
  activeChannel,
  boundAgents,
  conversationAgent,
  conversationThreadAgent,
  inConversation,
  navigate,
  onRouteBack,
  phoneLayout,
  selfConversation,
  threadId,
  toolId,
}: ChannelChatToolsInput) => {
  // Inside a conversation the tools are its agent's. In a DM they are the
  // conversation subject's; in a room they are the bound-agent set.
  const chatToolAgents = useMemo(
    () => resolveChatToolAgents({
      boundAgents,
      conversationAgent,
      conversationThreadAgent,
      inConversation,
    }),
    [boundAgents, conversationAgent, conversationThreadAgent, inConversation],
  )
  const { selectAgent, selectedAgent } = useChatToolAgent(
    activeChannel?.id ?? null,
    chatToolAgents,
  )
  // The self-conversation has no agent: its rail is the person's own Browser.
  const selfBrowser = selfConversation && chatToolAgents.length === 0
  const toolRail = useChatToolRail(
    selectedAgent?.id ?? (selfBrowser ? SELF_CHAT_TOOL_KEY : null),
    { remember: !phoneLayout },
  )
  const routeTool = parseOpenChatTool(toolId ?? null)
  const openTool = routeTool ?? toolRail.openTool
  const { key } = useLocation()
  const owner = activeChannel ? channelConversationPath(activeChannel) : '/channels'
  const conversationPath = threadId && owner.startsWith('/channels/') ? `${owner}/threads/${threadId}` : owner
  const closeTool = useCallback(() => {
    if (routeTool !== null) onRouteBack()
    else toolRail.close()
  }, [onRouteBack, routeTool, toolRail])
  const toggleTool = useCallback((tool: ChatToolId) => {
    if (routeTool === null) {
      toolRail.toggle(tool)
      return
    }
    // A routed tool closes by leaving its screen; choosing another reopens the
    // preferred rail column after returning to the conversation.
    void navigate(conversationPath)
    if (routeTool !== tool) toolRail.open(tool)
  }, [conversationPath, navigate, routeTool, toolRail])
  const selectChatToolAgent = useCallback((agentId: string) => {
    if (!phoneLayout && openTool !== null) writeOpenChatTool(agentId, openTool)
    selectAgent(agentId)
  }, [openTool, phoneLayout, selectAgent])
  const openToolScreen = useCallback((tool: ChatToolId) => {
    if (activeChannel) void navigate(`${conversationPath}/tools/${tool}`, { state: { interfaceChatOriginKey: key } })
  }, [activeChannel, conversationPath, key, navigate])

  return {
    chatToolAgents,
    closeTool,
    openTool,
    openToolScreen,
    routeTool,
    selectChatToolAgent,
    selectedAgent,
    selfBrowser,
    toggleTool,
  }
}
