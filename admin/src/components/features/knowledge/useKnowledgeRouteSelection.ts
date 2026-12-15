import { useEffect } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useOverlayLayerCovered } from '../../../navigation/overlay-layer'
import { useAgentDocuments } from '../../../facades/agents/hooks'
import type { KnowledgeNavigation } from './useKnowledgeNavigation'
import { useKnowledgeRootDirectory } from './useKnowledgeRootDirectory'

/** URL selection is authoritative on addressable surfaces; embedded scopes keep local selection. */
export const useKnowledgeRouteSelection = (navigation: KnowledgeNavigation, scopeSpaceId?: string) => {
  const { pathname } = useLocation()
  const { agentId, productView, spaceId } = useParams<{ agentId?: string; productView?: string; spaceId?: string }>()
  const covered = useOverlayLayerCovered()
  const agent = useAgentDocuments(scopeSpaceId ? undefined : agentId)
  const { selectedRoot, selectedSpaceId, activeProductView, selectSpace,
    selectAgentSpace, selectProductView, selectVirtual } = navigation
  useEffect(() => {
    if (covered || scopeSpaceId) return
    if (spaceId) {
      if (selectedSpaceId !== spaceId) selectSpace(spaceId)
      return
    }
    const home = agent.data?.space
    if (agentId && home?.canRead) {
      if (selectedRoot?.kind !== 'agent-space' || selectedRoot.agentId !== agentId || selectedRoot.spaceId !== home.id) {
        selectAgentSpace(agentId, home.id)
      }
      return
    }
    if (productView) {
      if (activeProductView !== productView) selectProductView(productView)
      return
    }
    const virtual = pathname === '/knowledge-base/latest' ? 'latest'
      : pathname === '/knowledge-base/shared-with-me' ? 'shared-with-me'
        : pathname === '/knowledge-base/agents' ? 'agents' : null
    if (virtual && selectedRoot?.kind !== virtual) selectVirtual(virtual)
  }, [activeProductView, agent.data?.space, agentId, covered, pathname, productView, scopeSpaceId,
    selectAgentSpace, selectedRoot, selectedSpaceId, selectProductView, selectSpace, selectVirtual, spaceId])
  useKnowledgeRootDirectory({ activeProductView, pathname,
    routeCovered: covered || Boolean(scopeSpaceId), selectedRoot, selectVirtual })
}
