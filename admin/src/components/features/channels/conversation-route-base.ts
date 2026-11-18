import { createContext, useContext } from 'react'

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
