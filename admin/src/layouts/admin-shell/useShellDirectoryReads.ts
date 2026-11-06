import { useMemo } from 'react'
import { useAgents } from '../../facades/agents/hooks'
import { useAgentMenu } from '../../facades/agents/menu-navigation'
import { useChannels } from '../../facades/channels/hooks'
import { useChannelNavigation } from '../../facades/channels/menu-navigation'
import { useFavorites } from '../../facades/favorites/hooks'
import { useProjects, useTeams } from '../../facades/projects/hooks'
import { useUsers } from '../../facades/users/hooks'
import { useUserNavigation } from '../../facades/users/menu-navigation'
import type { AgentRecord } from '../../lib/api-client'
import type { AgentNavigationRecord } from '../../lib/navigation-read-projections'

/** Canonical reads keep their authority; the shell's display projections can paint first. */
export const useShellDirectoryReads = () => {
  const channelQuery = useChannels()
  const projectsQuery = useProjects()
  const { data: teams = [] } = useTeams()
  const { data: agents = [] } = useAgents()
  const { data: allScopeAgents = [] } = useAgents({ scope: 'all' })
  const systemAgents = useMemo(
    () => allScopeAgents.filter((agent) => agent.systemManaged === true), [allScopeAgents],
  )
  const { data: favorites = [] } = useFavorites()
  const usersQuery = useUsers()
  const visibleMenu = useAgentMenu('visible')
  const allMenu = useAgentMenu('all')
  const navigationChannels = useChannelNavigation(channelQuery)
  const navigationUsers = useUserNavigation(usersQuery)
  const navigationAgents = useMemo(
    () => [...(allMenu ?? allScopeAgents), ...(visibleMenu ?? agents)],
    [agents, allMenu, allScopeAgents, visibleMenu],
  )
  return {
    channels: channelQuery.data ?? [],
    navigationChannels: navigationChannels ?? [],
    projectsQuery,
    projects: projectsQuery.data ?? [],
    teams, agents, systemAgents, favorites,
    navigationUsers: navigationUsers ?? [],
    navigationAgents,
  }
}

export const useShellAgentLookup = (agents: AgentNavigationRecord[], personalAssistant: AgentRecord | null) =>
  useMemo(() => {
    const byId = new Map<string, AgentNavigationRecord>(agents.map((agent) => [agent.id, agent]))
    if (personalAssistant) byId.set(personalAssistant.id, personalAssistant)
    return byId
  }, [agents, personalAssistant])
