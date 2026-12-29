import { createContext, useContext } from 'react'
import type { ChannelRecord } from '../../../lib/api-client'
import { channelConversationPath } from '../../../lib/channel-route'
import { FAMILY_CHAT_ROOT } from '../../../navigation/family-paths'

/**
 * Where an ordinary conversation's own screens live: `/channels` in the work
 * interface. A surface that mounts the same conversation under its own
 * address (the family chat, `/family/chat`) provides its base here, so the
 * conversation's reply threads open under that address too, with the same
 * `…/:channelId/threads/:threadId/replies/:rootMessageId` shape, instead of
 * leaving for `/channels`. Integrated conversations (a dashboard's, Clients')
 * keep their owners' paths (`channelConversationPath`).
 */
export const DEFAULT_CONVERSATION_ROUTE_BASE = '/channels'

export const ConversationRouteBase = createContext<string>(DEFAULT_CONVERSATION_ROUTE_BASE)

export const useConversationRouteBase = (): string => useContext(ConversationRouteBase)

/** General and Family close to the room. A named conversation keeps its own feed. */
export const conversationPaneRoutes = (
  routeBase: string,
  channelId: string | undefined,
  channel: ChannelRecord | null | undefined,
  threadId: string | undefined,
) => {
  const owner = channel?.dashboardId || channel?.scope === 'clients'
    ? channelConversationPath(channel) : `${routeBase}/${channelId}`
  const thread = channel?.dashboardId ? owner : `${owner}/threads/${threadId}`
  const named = routeBase === DEFAULT_CONVERSATION_ROUTE_BASE && threadId && threadId !== channel?.defaultThreadId
  const conversation = named || channel?.scope === 'clients' ? thread : owner
  return { conversation, owner, thread }
}

/** Copied links and search results must reach the same conversation and reply pane. */
export const conversationMessageRoute = (
  routeBase: string,
  channelId: string,
  channel: ChannelRecord | null | undefined,
  message: { threadId: string; id: string; rootMessageId?: string | null },
) => {
  const { owner, thread } = conversationPaneRoutes(routeBase, channelId, channel, message.threadId)
  const pane = message.rootMessageId ? `${thread}/replies/${message.rootMessageId}`
    : routeBase === FAMILY_CHAT_ROOT ? owner : thread
  return `${pane}?message=${encodeURIComponent(message.id)}`
}
