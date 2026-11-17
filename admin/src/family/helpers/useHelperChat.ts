import { useAgentDmDoorway } from '../../providers/useDirectConversationNavigation'

/**
 * Where a family draws a person's conversation with a helper: its own chat in
 * the Chat section (`/family/chat/:channelId`).
 */
export const familyConversationPath = (channelId: string): string =>
  `/family/chat/${encodeURIComponent(channelId)}`

/**
 * Opens this person's conversation with a helper through the doorway the work
 * Agents page uses (`useAgentDmDoorway`): the server finds or makes the
 * one-to-one conversation, for the Personal Assistant its home, and the family
 * shows it in Chat.
 */
export const useHelperChat = () => {
  const doorway = useAgentDmDoorway()
  return {
    isPending: doorway.isPending,
    open: (agentId: string, onError: (error: Error) => void) =>
      doorway.open(agentId, onError, { path: familyConversationPath }),
  }
}
