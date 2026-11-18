import { useAgentDmDoorway } from '../../providers/useDirectConversationNavigation'
import { familyConversationPath } from '../../navigation/family-paths'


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
