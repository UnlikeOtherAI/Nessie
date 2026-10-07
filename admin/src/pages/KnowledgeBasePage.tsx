import { useEffect, useRef } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useKnowledge } from '../components/features/knowledge/KnowledgeProvider'
import { useKnowledgePageDeepLink } from '../components/features/knowledge/useKnowledgePageDeepLink'
import { KnowledgeWorkspace } from '../components/features/knowledge/KnowledgeWorkspace'
import { useAgentDocuments } from '../facades/agents/hooks'
import { useOverlayLayerCovered } from '../navigation/overlay-layer'
import { AgentKnowledgeTabs } from '../components/features/agents/AgentKnowledgeTabs'

/**
 * The Knowledge section's one page. Every route under `/knowledge-base` lands
 * here and says which root row is open; the Finder is the same component
 * either way, so a sibling swap is a selection change rather than a remount.
 *
 * There is no `ScreenHeader` here. The Finder's root column *is* the screen —
 * `ColumnBrowserColumn screen` renders the `h1` and the toolbar — which is
 * what lets the column carry the actions on both layouts instead of a header
 * above it carrying them on one.
 */
export const KnowledgeBasePage = () => {
  const { pathname } = useLocation()
  const routeCovered = useOverlayLayerCovered()
  const { agentId, productView, spaceId } = useParams<{
    agentId?: string
    productView?: string
    spaceId?: string
  }>()
  const {
    activeProductView,
    selectedRoot,
    selectedSpaceId,
    selectAgentSpace,
    selectProductView,
    selectSpace,
    selectVirtual,
  } = useKnowledge()
  const agentDocuments = useAgentDocuments(agentId)
  const rootDirectoryEntered = useRef(false)

  // Deep link from elsewhere (an approval's "Open page" link, a search result,
  // a DeepWater research run's native Knowledge document) — shared with the
  // project Docs tab, which accepts the same `?spaceId=&pageId=` params.
  useKnowledgePageDeepLink()

  // The routes are addressable so the phone shell can keep and animate the
  // outgoing screen. Sync them back into the shared browser, so a cold deep
  // link opens the same content.
  useEffect(() => {
    if (routeCovered) return
    if (spaceId && selectedSpaceId !== spaceId) selectSpace(spaceId)
  }, [routeCovered, selectedSpaceId, selectSpace, spaceId])

  useEffect(() => {
    if (routeCovered) return
    const home = agentDocuments.data?.space
    if (!agentId || !home?.canRead) return
    if (selectedRoot?.kind !== 'agent-space'
      || selectedRoot.agentId !== agentId
      || selectedRoot.spaceId !== home.id) {
      selectAgentSpace(agentId, home.id)
    }
  }, [agentDocuments.data?.space, agentId, routeCovered, selectAgentSpace, selectedRoot])

  useEffect(() => {
    if (routeCovered) return
    if (productView && activeProductView !== productView) selectProductView(productView)
  }, [activeProductView, productView, routeCovered, selectProductView])

  useEffect(() => {
    if (routeCovered) return
    const wanted = pathname.endsWith('/latest')
      ? 'latest'
      : pathname.endsWith('/shared-with-me')
        ? 'shared-with-me'
        : pathname.endsWith('/agents')
          ? 'agents'
          : null
    if (wanted && selectedRoot?.kind !== wanted) selectVirtual(wanted)
  }, [pathname, routeCovered, selectedRoot, selectVirtual])

  // The base route is the root directory itself. Browser Back, a shared link,
  // or another doorway can reach it without going through the Finder's own
  // Back button, so clear the old virtual/space/product selection as well.
  useEffect(() => {
    if (routeCovered || pathname !== '/knowledge-base') {
      rootDirectoryEntered.current = false
      return
    }
    // Clear on arrival; an authorized page-only intent subsequently selects
    // its home here, and that selection must not erase the document it opened.
    if (rootDirectoryEntered.current) return
    rootDirectoryEntered.current = true
    if (selectedRoot !== null || activeProductView !== undefined) selectVirtual(null)
  }, [activeProductView, pathname, routeCovered, selectedRoot, selectVirtual])

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        {/* An agent's Knowledge doorway opens its Memories beside its documents. */}
        {agentId && !agentDocuments.data?.projectedCoreDocuments
          ? <AgentKnowledgeTabs agentId={agentId}><KnowledgeWorkspace /></AgentKnowledgeTabs>
          : <KnowledgeWorkspace />}
      </div>
    </div>
  )
}
