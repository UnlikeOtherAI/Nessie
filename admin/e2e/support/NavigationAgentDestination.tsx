import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { useApiClient } from '../../src/providers/ApiClientProvider'
import type { AgentRecord } from '../../src/lib/api-client'
import { AgentPage } from '../../src/components/features/agents/page/AgentPage'
import { useOpenRoute } from '../../src/navigation/useOpenRoute'

/** The real completed agent page, read back through the fixture API boundary. */
export const NavigationAgentDestination = () => {
  const { agentId } = useParams()
  const api = useApiClient()
  const open = useOpenRoute()
  const agent = useQuery({ queryKey: ['navigation-fixture-agent', agentId],
    queryFn: () => api.get<AgentRecord>(`/api/agents/${agentId}`) })
  return agent.data ? <div className="h-screen" data-testid="navigation-created-agent">
    <AgentPage agent={agent.data} onBack={() => { void open('/admin/agents') }} />
  </div> : null
}
