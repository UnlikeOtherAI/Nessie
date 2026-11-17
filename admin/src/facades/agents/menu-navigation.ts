import { AgentNavigationSchema } from '../../lib/navigation-read-projections'
import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { agentKeys } from './keys'
import type { AgentListScope } from './queries'
import { useAgentIdentities } from './identity-directory'
import { useMemo } from 'react'
import { menusFromAll } from './menu-read-reconciliation'

const menuSchema = AgentNavigationSchema.array()
const allKey = agentKeys.menu('all')

/**
 * The agent menus, from the one `?scope=all` read (or its saved projection
 * until that read answers). `visible` is the same rows without the system tier.
 */
export const useAgentMenu = (scope: AgentListScope) => {
  const allSource = useAgentIdentities()
  const all = useSavedProductRead(allKey, menuSchema, allSource, agentKeys.identities)
  const menus = useMemo(() => menusFromAll(all), [all])
  return menus[scope]
}
