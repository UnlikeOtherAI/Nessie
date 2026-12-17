import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { channelConversationPath } from '../../../lib/channel-route'
import { useRedirect } from '../../../navigation/redirect'
import { useTranslation } from 'react-i18next'
import { useChannelPlaceableAgents } from '../../../facades/agents/hooks'
import { useIsOrganizationAdmin, useNavigationStyle } from '../../../facades/auth/hooks'
import { useChannelById, useChannels } from '../../../facades/channels/hooks'
import { isPersonalAssistantChannel, usePersonalAssistant } from '../../../facades/personal-assistant/hooks'
import type { ChannelPanel } from '../../../lib/interface/catalogue.generated'
import { areConversationParticipantsSettled } from './channel-tabs'
import { useChannelTabItems } from './ChannelTabBar'
import { useChannelTab } from './workspace/useChannelTab'

/** Swift's transcript uses the same room-specific choices as the mounted Channels workspace. */
export function NativeConversationSections({ path, publish }: { path: string; publish: (model: string) => void }) {
  const [, , channelId, , threadId] = path.split('/')
  const rooms = useChannels()
  const listed = rooms.data?.find(channel => channel.id === channelId)
  const direct = useChannelById(listed ? undefined : channelId)
  const channel = listed ?? direct.data
  const activeChannel = channel && !('access' in channel) ? channel : null
  const location = useLocation()
  const redirect = useRedirect()
  const integrated = activeChannel?.dashboardId && channelConversationPath(activeChannel)
  useEffect(() => {
    if (integrated) redirect(integrated + location.search, { state: location.state })
  }, [integrated, location.search, location.state, redirect])
  const agents = useChannelPlaceableAgents()
  const boundAgents = (agents.data ?? []).filter(agent => activeChannel && agent.channelIds.includes(activeChannel.id))
  const personal = isPersonalAssistantChannel(activeChannel)
  const assistant = usePersonalAssistant(personal)
  const directConversation = activeChannel?.type === 'dm' || personal
  const tabs = useChannelTab({
    activeChannel, boundAgents, isPersonalAssistantConversation: personal, isConversationSurface: directConversation,
    navigationStyle: useNavigationStyle(), conversationsColumnFits: false, threadId: threadId || null,
    isOrganizationAdmin: useIsOrganizationAdmin(),
    personalAssistantAgent: assistant.data?.agent ?? boundAgents[0] ?? null,
    participantsSettled: areConversationParticipantsSettled({ agentsPending: agents.isPending,
      channelsPending: !activeChannel || rooms.isPending, personalAssistantPending: assistant.isPending,
      isPersonalAssistantConversation: personal, systemAgentsPending: agents.systemAgentsPending }),
  })
  // The native picker draws only sections it has a panel for: iOS has no
  // Tickets panel yet (ConversationChrome draws an empty view), and its
  // Triggers panel manages triggers, so it is published by the managers' rule
  // and never for the DM person's read-only list. The web tabs stay, on phones too.
  const items = useChannelTabItems({
    showConversationsTab: tabs.conversationsTabAvailable, showAgentsTab: tabs.agentsTabAvailable,
    showTicketsTab: false,
    showTodosTab: tabs.todosTabAvailable, showTriggersTab: tabs.managedTriggersTabAvailable,
    showAutomationsTab: !directConversation,
  })
  const { t } = useTranslation('channels')
  const model: ChannelPanel = { id: path, layout: 'picker', label: t('tabs.sections'),
    controls: activeChannel ? items.map(item => ({
      id: item.value, label: item.label, role: 'choice', selected: item.value === 'messages',
    })) : [] }
  const json = JSON.stringify(model)
  useEffect(() => publish(json), [json, publish])
  return null
}
