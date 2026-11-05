import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { KnowledgeProvider } from '../../src/components/features/knowledge/KnowledgeProvider'
import { KnowledgeBasePage } from '../../src/pages/KnowledgeBasePage'

/** Follow a ticket link through the real Documents route and reader. */
export const DocumentLinksNavigation = ({ children }: { children: ReactNode }) => {
  const location = useLocation()
  if (!location.pathname.startsWith('/knowledge-base')) return children
  const spaceId = new URLSearchParams(location.search).get('spaceId') ?? location.pathname.split('/')[3]
  return <KnowledgeProvider spaceId={spaceId}>
    <div className="h-screen" data-testid="linked-document-destination"><KnowledgeBasePage /></div>
  </KnowledgeProvider>
}
