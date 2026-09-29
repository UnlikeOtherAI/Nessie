import { dmConversationsPageSize } from '../../components/features/agents/conversations/dm-conversations-page'
import { useAgentConversations } from '../../facades/agents/hooks'
import type { NavigationStyle } from '../../lib/navigation-style'

/**
 * Whether an agent DM holds any conversation yet — the fact that decides
 * whether its conversations column or tab is drawn at all in Classic, and what
 * its home says in Tree. A DM nobody has talked in has nothing to list, so it
 * shows its home alone.
 *
 * It reads the very page the reader's own list reads (the DM's room,
 * unsearched, `dmConversationsPageSize` of their navigation style), so asking
 * costs nothing that list would not ask anyway, and the read cache keeps that
 * page on disk: a reload knows before the network answers. Starting the first
 * conversation invalidates the agent's list, which is what brings the column
 * in. The DM's General thread counts once something has been said in it, as
 * the list itself names it.
 *
 * `null` while it is not known, or when this is not an agent DM.
 */
export const useAgentDmHasConversations = (input: {
  agentId: string | null
  channelId: string | null
  navigationStyle: NavigationStyle
}): boolean | null => {
  const enabled = input.agentId !== null && input.channelId !== null
  const query = useAgentConversations(input.agentId ?? undefined, {
    enabled,
    room: { channelId: input.channelId ?? '', pageSize: dmConversationsPageSize(input.navigationStyle) },
  })
  if (!enabled || query.isPending) return null
  return query.data.length > 0
}
