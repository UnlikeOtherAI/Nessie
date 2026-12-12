import { useAuthSession } from '../../providers/auth-session-context'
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
  const projectsAllowed = useAuthSession().me?.context.allowedSections?.includes('projects') !== false
  const projectsQuery = useProjects(projectsAllowed)
  const { data: teams = [] } = useTeams()
  const { data: agents = [] } = useAgents()
  const { data: allScopeAgents = [] } = useAgents({ scope: 'all' })
  const systemAgents = useMemo(
    () => allScopeAgents.filter((agent) => agent.systemManaged === true), [allScopeAgents],
  )
  const { data: favorites = [] } = useFavorites()
  const usersQuery = useUsers()
  const navigationAgents = useAgentMenu('all')
  const navigationChannels = useChannelNavigation(channelQuery)
  const navigationUsers = useUserNavigation(usersQuery)
  return {
    channels: channelQuery.data ?? [],
    navigationChannels: navigationChannels ?? [],
    projectsQuery,
    projects: projectsAllowed ? projectsQuery.data ?? [] : [],
    teams, agents, systemAgents, favorites,
    navigationUsers: navigationUsers ?? [],
    navigationAgents: navigationAgents ?? [],
  }
}

export const useShellAgentLookup = (agents: AgentNavigationRecord[], personalAssistant: AgentRecord | null) =>
  useMemo(() => {
    const byId = new Map<string, AgentNavigationRecord>(agents.map((agent) => [agent.id, agent]))
    if (personalAssistant) byId.set(personalAssistant.id, personalAssistant)
    return byId
  }, [agents, personalAssistant])
