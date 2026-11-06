import { AgentNavigationSchema } from '../../lib/navigation-read-projections'
import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { agentKeys } from './keys'
import { useAgents, type AgentListScope } from './queries'
import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { reconcileAgentMenus } from './menu-read-reconciliation'

const menuSchema = AgentNavigationSchema.array()
const visibleKey = agentKeys.menu('visible')
const allKey = agentKeys.menu('all')

export const useAgentMenu = (scope: AgentListScope) => {
  const client = useQueryClient()
  const visibleSource = useAgents()
  const allSource = useAgents({ scope: 'all' })
  const visible = useSavedProductRead(visibleKey, menuSchema, visibleSource, agentKeys.all)
  const all = useSavedProductRead(allKey, menuSchema, allSource, agentKeys.allScopes)
  const visibleLive = visible !== undefined && visibleSource.data !== undefined
  const allLive = all !== undefined && allSource.data !== undefined
  const visibleAt = visibleLive ? visibleSource.dataUpdatedAt : client.getQueryState(visibleKey)?.dataUpdatedAt ?? 0
  const allAt = allLive ? allSource.dataUpdatedAt : client.getQueryState(allKey)?.dataUpdatedAt ?? 0
  const menus = useMemo(() => reconcileAgentMenus(
    { data: visible, fromLive: visibleLive, updatedAt: visibleAt },
    { data: all, fromLive: allLive, updatedAt: allAt },
  ), [visible, visibleLive, visibleAt, all, allLive, allAt])
  return menus[scope]
}
