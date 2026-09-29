import { useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLatestAgentConversation } from '../../facades/agents/hooks'
import { useNavigationStyle } from '../../facades/auth/hooks'
import type { ChannelRecord } from '../../lib/api-client'
import { conversationPath } from '../../components/features/agents/conversations/AgentConversationList'
import { dmConversationsPageSize } from '../../components/features/agents/conversations/dm-conversations-page'

/**
 * Where pressing a channel's sidebar entry lands, on every layout — the
 * Channels sidebar and the phone's list are the same entries.
 *
 * An agent DM whose reader chose "Start with the latest conversation" on its
 * home (`startWithLatestConversation`) opens the latest conversation held in
 * it rather than the home; with nothing said there yet, the home. Pressed
 * while already in that DM, the entry goes to the home, which is where the
 * choice is made and unmade — so the home stays one press away.
 *
 * The latest conversation is asked for afresh (`useLatestAgentConversation`),
 * so the answer is never an order the list cached before the last send. It is
 * asked for through the page of the list the reader will see, their style's
 * (`dmConversationsPageSize`), so the answer brings that list up to date too.
 * Only the newest press navigates: an answer that arrives after the reader
 * pressed something else is dropped rather than pulling them back.
 */
export const useAgentDmEntry = (input: {
  /** The agent each agent DM on the sidebar is with. */
  agentIdByDmChannelId: ReadonlyMap<string, string>
  channels: readonly ChannelRecord[]
  currentChannelId: string | undefined
}) => {
  const navigate = useNavigate()
  const latestConversation = useLatestAgentConversation()
  const pressRef = useRef(0)
  const pageSize = dmConversationsPageSize(useNavigationStyle())
  const { agentIdByDmChannelId, channels, currentChannelId } = input

  return useCallback((channelId: string) => {
    const press = pressRef.current + 1
    pressRef.current = press
    const home = `/channels/${channelId}`
    const agentId = agentIdByDmChannelId.get(channelId)
    const startsWithLatest = channels
      .find((channel) => channel.id === channelId)?.startWithLatestConversation === true
    if (!agentId || !startsWithLatest || channelId === currentChannelId) {
      void navigate(home)
      return
    }
    const land = (to: string) => {
      if (pressRef.current === press) void navigate(to)
    }
    latestConversation({ agentId, channelId, pageSize }).then(
      (latest) => land(latest ? conversationPath(latest) : home),
      // The list could not be read: the home is still the DM.
      () => land(home),
    )
  }, [agentIdByDmChannelId, channels, currentChannelId, latestConversation, navigate, pageSize])
}
