import { AgentNavigationSchema } from '../../lib/navigation-read-projections'
import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { agentKeys } from './keys'
import { useAgents, type AgentListScope } from './queries'

const menuSchema = AgentNavigationSchema.array()
const visibleKey = agentKeys.menu('visible')
const allKey = agentKeys.menu('all')

export const useAgentMenu = (scope: AgentListScope) => {
  const source = useAgents({ scope })
  return useSavedProductRead(scope === 'all' ? allKey : visibleKey, menuSchema, source,
    scope === 'all' ? agentKeys.allScopes : agentKeys.all)
}
