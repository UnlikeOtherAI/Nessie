import { useEffect, useLayoutEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { channelConversationPath } from '../../../lib/channel-route'
import { useRedirect } from '../../../navigation/redirect'
import { useTranslation } from 'react-i18next'
import { useChannelPlaceableAgents } from '../../../facades/agents/hooks'
import { useIsOrganizationAdmin, useNavigationStyle } from '../../../facades/auth/hooks'
import { useChannelById, useChannels } from '../../../facades/channels/hooks'
import { isPersonalAssistantChannel, usePersonalAssistant } from '../../../facades/personal-assistant/hooks'
import type { ChannelPanel } from '../../../lib/interface/catalogue.generated'
import { areConversationParticipantsSettled, nativeConversationChoices } from './channel-tabs'
import { useChannelTabItems } from './ChannelTabBar'
import { useChannelTab } from './workspace/useChannelTab'

/** Both native transcripts use the mounted Channels workspace's room-specific choices. */
export function NativeConversationSections({ path, expanded, publish }: {
  path: string; expanded: boolean; publish: (model: string) => void
}) {
  const [, , channelId, , threadId] = path.toLowerCase().split('/')
  const rooms = useChannels()
  const listed = rooms.isError ? undefined : rooms.data?.find(channel => channel.id === channelId)
  const direct = useChannelById(listed ? undefined : channelId)
  const channel = listed ?? direct.data
  const activeChannel = channel && !('access' in channel) && channel.id === channelId && (listed || !direct.isError)
    ? channel : null
  const location = useLocation()
  const redirect = useRedirect()
  const integrated = activeChannel?.dashboardId && channelConversationPath(activeChannel)
  useEffect(() => {
    if (integrated) redirect(integrated + location.search, { state: location.state })
  }, [integrated, location.search, location.state, redirect])
  const agents = useChannelPlaceableAgents()
  const boundAgents = agents.isError ? []
    : agents.data.filter(agent => activeChannel && agent.channelIds.includes(activeChannel.id))
  const personal = isPersonalAssistantChannel(activeChannel)
  const assistant = usePersonalAssistant(personal)
  const directConversation = activeChannel?.type === 'dm' || personal
  const personalAgent = !assistant.isError && assistant.data?.channel?.id === activeChannel?.id
    ? assistant.data?.agent : null
  // The native menu has no conversation children. Keep the list accessible
  // from the transcript even when the web sidebar uses Tree.
  const style = useNavigationStyle()
  const tabs = useChannelTab({
    activeChannel, boundAgents, isPersonalAssistantConversation: personal, isConversationSurface: directConversation,
    navigationStyle: expanded ? 'classic' : style, conversationsColumnFits: false, threadId: threadId || null,
    isOrganizationAdmin: useIsOrganizationAdmin(),
    personalAssistantAgent: personalAgent ?? (boundAgents.length === 1 ? boundAgents[0] ?? null : null),
    participantsSettled: areConversationParticipantsSettled({ agentsPending: agents.isPending,
      channelsPending: !activeChannel || rooms.isPending, personalAssistantPending: assistant.isPending,
      isPersonalAssistantConversation: personal, systemAgentsPending: agents.systemAgentsPending }),
  })
  const items = useChannelTabItems({
    showConversationsTab: tabs.conversationsTabAvailable, showAgentsTab: tabs.agentsTabAvailable,
    ...nativeConversationChoices(tabs, expanded),
    showTodosTab: tabs.todosTabAvailable,
    showAutomationsTab: !directConversation,
  })
  const { t } = useTranslation('channels')
  const selected = new URLSearchParams(location.search).has('tab') ? tabs.visibleActiveTab : 'messages'
  const model: ChannelPanel = { id: path, layout: 'picker', label: t('tabs.sections'),
    controls: activeChannel ? items.map(item => ({
      id: item.value, label: item.label, role: 'choice', selected: item.value === selected,
    })) : [] }
  const json = JSON.stringify(model)
  useLayoutEffect(() => publish(json), [json, publish])
  return null
}
