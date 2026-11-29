import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { parseDocumentPackage } from '@nessie/schemas'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useKnowledgePages, type KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../../facades/knowledge/keys'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { wireframeFileTarget } from './file-route'
import { packageRouteFile, siblingDocumentPath } from './sibling-route'

/**
 * A prototype too large for one package is split across packages in one folder.
 * Route ids stay unique across them, so a link this package cannot resolve opens
 * the sibling that owns the route.
 */
export const useSiblingPackageRoute = (page: KnowledgePageRecord,
  location: { pathname: string; search: string; hash: string }) => {
  const api = useApiClient()
  const cache = useQueryClient()
  const open = useOpenRoute()
  const summaries = useKnowledgePages(page.spaceId).data
  return useCallback(async (routeId: string): Promise<boolean> => {
    const siblings = (summaries ?? []).filter(row => row.kind === 'package'
      && row.parentPageId === page.parentPageId && row.id !== page.id)
    for (const sibling of siblings) {
      const record = await cache.fetchQuery({ queryKey: knowledgeKeys.page(sibling.id), staleTime: 30_000,
        queryFn: () => api.get<KnowledgePageRecord>(`/api/knowledge-base/pages/${sibling.id}`) })
      const body = record.latestVersion?.body
      if (!body) continue
      let file: string | undefined
      try { file = packageRouteFile(parseDocumentPackage(body).files, routeId) } catch { continue }
      const pathname = file ? siblingDocumentPath(location.pathname, page.id, sibling.id) : undefined
      if (!file || !pathname) continue
      await open(wireframeFileTarget(location, sibling.id, file, pathname))
      return true
    }
    return false
  }, [summaries, page.id, page.parentPageId, cache, api, open, location])
}
