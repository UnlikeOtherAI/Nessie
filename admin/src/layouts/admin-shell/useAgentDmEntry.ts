import { useCallback, useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { ChannelRecordSchema } from '@nessie/schemas'
import { useLatestAgentConversation } from '../../facades/agents/hooks'
import { conversationPath } from '../../components/features/agents/conversations/AgentConversationList'
import { menuReturnState } from '../../navigation/menu-return'
import { useApiClient } from '../../providers/ApiClientProvider'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'

/** Where a Channels menu row lands, on every layout. */
export const useAgentDmEntry = (input: {
  agentIdByDmChannelId: ReadonlyMap<string, string>
  currentChannelId: string | undefined
}) => {
  const apiClient = useApiClient()
  const location = useLocation()
  const navigation = usePhoneNavigation()
  const latestConversation = useLatestAgentConversation()
  const pressRef = useRef(0)
  const locationKeyRef = useRef(location.key)
  useLayoutEffect(() => { locationKeyRef.current = location.key }, [location.key])
  const { agentIdByDmChannelId, currentChannelId } = input

  return useCallback((channelId: string) => {
    const press = pressRef.current + 1
    pressRef.current = press
    const originKey = locationKeyRef.current
    const home = `/channels/${channelId}`
    const agentId = agentIdByDmChannelId.get(channelId)
    // Pressing the active DM opens its home, where the choice is changed.
    if (!agentId || channelId === currentChannelId) {
      navigation?.openFromMenu(home, menuReturnState())
      return
    }
    const land = (to: string) => {
      if (pressRef.current === press && locationKeyRef.current === originKey) {
        navigation?.openFromMenu(to, menuReturnState())
      }
    }
    // The preference belongs to this reader and may have changed in another
    // viewport. Read it now instead of trusting the menu's prior channels list.
    apiClient.get('/api/channels', ChannelRecordSchema.array()).then(
      (channels) => {
        if (pressRef.current !== press || locationKeyRef.current !== originKey) return
        if (channels.find((channel) => channel.id === channelId)?.startWithLatestConversation !== true) {
          land(home)
          return
        }
        latestConversation({ agentId, channelId }).then(
          (latest) => land(latest ? conversationPath(latest) : home),
          () => land(home),
        )
      },
      () => land(home),
    )
  }, [agentIdByDmChannelId, apiClient, currentChannelId, latestConversation, navigation])
}
