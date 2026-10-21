import { useParams } from 'react-router-dom'
import { useKnowledgePageDeepLink } from '../components/features/knowledge/useKnowledgePageDeepLink'
import { KnowledgeWorkspace } from '../components/features/knowledge/KnowledgeWorkspace'
import { useAgentDocuments } from '../facades/agents/hooks'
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
  const { agentId } = useParams<{
    agentId?: string
    productView?: string
    spaceId?: string
  }>()
  const agentDocuments = useAgentDocuments(agentId)

  // Deep link from elsewhere (an approval's "Open page" link, a search result,
  // a DeepWater research run's native Knowledge document) — shared with the
  // project Docs tab, which accepts the same `?spaceId=&pageId=` params.
  useKnowledgePageDeepLink()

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
