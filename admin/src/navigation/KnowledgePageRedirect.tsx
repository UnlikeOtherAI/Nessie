import { useLocation, useParams } from 'react-router-dom'
import { RedirectRoute } from './RedirectRoute'

// Previously generated chat links named a page without its home. Resolve that
// existing bookmark through the shared page intent, whose lookup enforces access.
export const KnowledgePageRedirect = () => {
  const { pageId } = useParams<{ pageId: string }>()
  const location = useLocation()
  const search = new URLSearchParams(location.search)
  search.delete('spaceId')
  if (pageId) search.set('pageId', pageId)
  return <RedirectRoute to={{ pathname: '/knowledge-base', search: `?${search}`, hash: location.hash }} />
}
