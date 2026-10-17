import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { AgentDirectoryRecord } from '@nessie/schemas'
import { isCurrentTeamContent } from '../../lib/team-content-context'
import { useTeamContentContext } from '../../providers/useTeamContentContext'

/** The shell's existing quick look; system configuration has its own entitled page. */
export const useAgentSelection = (
  agents: readonly AgentDirectoryRecord[],
  allScopeAgents: readonly AgentDirectoryRecord[],
  currentChannelId: string | undefined,
) => {
  const navigate = useNavigate()
  const content = useTeamContentContext()
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null)
  const selectedAgent = useMemo(
    () => agents.find((agent) => agent.id === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  )
  const selectAgent = useCallback((agentId: string) => {
    if (content.key === null || !isCurrentTeamContent(content)) return
    const agent = allScopeAgents.find((row) => row.id === agentId)
    if (!agent) return
    if (agent.systemManaged) {
      setSelectedAgentId(null)
      void navigate(`/admin/agents/${agent.id}`)
      return
    }
    setSelectedAgentId(agentId)
  }, [allScopeAgents, content, navigate])
  const closeAgentDrawer = useCallback(() => setSelectedAgentId(null), [])

  useEffect(() => setSelectedAgentId(null), [currentChannelId, content.generation])
  useEffect(() => {
    if (!currentChannelId || !agents.some((agent) => agent.id === selectedAgentId)) {
      setSelectedAgentId(null)
    }
  }, [agents, currentChannelId, selectedAgentId])

  return { selectedAgent, selectedAgentId, selectAgent, closeAgentDrawer }
}
