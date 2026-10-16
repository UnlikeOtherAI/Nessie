import { AgentMenuRecordSchema } from '@nessie/schemas'
import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { agentKeys } from './keys'
import { isVisibleAgent, useAgents, type AgentListScope } from './queries'

const menuSchema = AgentMenuRecordSchema.array()
const visibleMenuSchema = menuSchema.transform((agents) => agents.filter(isVisibleAgent))
const visibleKey = agentKeys.menu('visible')
const allKey = agentKeys.menu('all')

export const useAgentMenu = (scope: AgentListScope) => {
  // Projection must observe the canonical array itself so late-refusal fencing
  // can compare its identity with the shared directory Query state.
  const source = useAgents({ scope: 'all' })
  return useSavedProductRead(scope === 'all' ? allKey : visibleKey,
    scope === 'all' ? menuSchema : visibleMenuSchema, source, agentKeys.directory)
}
