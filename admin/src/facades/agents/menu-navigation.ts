import { AgentMenuRecordSchema } from '@nessie/schemas'
import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { agentKeys } from './keys'
import { useAgents, type AgentListScope } from './queries'

const menuSchema = AgentMenuRecordSchema.array()
const visibleKey = agentKeys.menu('visible')
const allKey = agentKeys.menu('all')

export const useAgentMenu = (scope: AgentListScope) => {
  const source = useAgents({ scope })
  return useSavedProductRead(scope === 'all' ? allKey : visibleKey, menuSchema, source,
    scope === 'all' ? agentKeys.allScopes : agentKeys.all)
}
