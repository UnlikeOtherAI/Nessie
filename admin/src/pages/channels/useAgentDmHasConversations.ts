import { AGENT_CONVERSATION_BROWSER_PAGE_SIZE } from '../../components/features/agents/conversations/AgentConversationBrowser'
import { useAgentConversations } from '../../facades/agents/hooks'

/**
 * Whether an agent DM holds any conversation yet — the fact that decides
 * whether its conversations column or tab is drawn at all. A DM nobody has
 * talked in has nothing to list, so it shows its home alone.
 *
 * It reads the very page the column's own list reads (the DM's room,
 * unsearched, `AGENT_CONVERSATION_BROWSER_PAGE_SIZE` rows), so asking costs
 * nothing the column would not ask anyway, and the read cache keeps that page
 * on disk: a reload knows before the network answers. Starting the first
 * conversation invalidates the agent's list, which is what brings the column
 * in. The DM's General thread counts once something has been said in it, as
 * the list itself names it.
 *
 * `null` while it is not known, or when this is not an agent DM.
 */
export const useAgentDmHasConversations = (input: {
  agentId: string | null
  channelId: string | null
}): boolean | null => {
  const enabled = input.agentId !== null && input.channelId !== null
  const query = useAgentConversations(input.agentId ?? undefined, {
    enabled,
    room: { channelId: input.channelId ?? '', pageSize: AGENT_CONVERSATION_BROWSER_PAGE_SIZE },
  })
  if (!enabled || query.isPending) return null
  return query.data.length > 0
}
