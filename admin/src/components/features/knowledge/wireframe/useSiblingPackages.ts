import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { parseDocumentPackage } from '@nessie/schemas'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useKnowledgePages, type KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { knowledgeKeys, wireframeSiblingKeys } from '../../../../facades/knowledge/keys'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { wireframeFileTarget } from './file-route'
import { packageRouteFile, packageRouteIds, siblingDocumentPath } from './sibling-route'

interface Sibling { id: string; files: Record<string, string>; routeIds: string[] }

/**
 * A prototype too large for one package is split across packages in one folder.
 * Route ids stay unique across them, so a link this package cannot resolve opens
 * the sibling that owns the route. The ids are known up front because the engine
 * draws a menu entry as a link only for a route it has been told about.
 */
export const useSiblingPackages = (page: KnowledgePageRecord,
  location: { pathname: string; search: string; hash: string }) => {
  const api = useApiClient()
  const cache = useQueryClient()
  const open = useOpenRoute()
  const summaries = useKnowledgePages(page.spaceId).data
  const siblingIds = useMemo(() => (summaries ?? [])
    .filter(row => row.kind === 'package' && row.parentPageId === page.parentPageId && row.id !== page.id)
    .map(row => row.id), [summaries, page.id, page.parentPageId])
  const siblings = useQuery({
    queryKey: wireframeSiblingKeys.of(page.id, siblingIds), enabled: siblingIds.length > 0, staleTime: 30_000,
    queryFn: async (): Promise<Sibling[]> => (await Promise.all(siblingIds.map(async id => {
      const record = await cache.fetchQuery({ queryKey: knowledgeKeys.page(id), staleTime: 30_000,
        queryFn: () => api.get<KnowledgePageRecord>(`/api/knowledge-base/pages/${id}`) })
      const body = record.latestVersion?.body
      if (!body) return []
      try {
        const files = parseDocumentPackage(body).files
        return [{ id, files, routeIds: packageRouteIds(files) }]
      } catch { return [] }
    }))).flat(),
  }).data
  const routeIds = useMemo(() => (siblings ?? []).flatMap(sibling => sibling.routeIds), [siblings])
  const openRoute = useCallback(async (routeId: string): Promise<boolean> => {
    for (const sibling of siblings ?? []) {
      const file = packageRouteFile(sibling.files, routeId)
      const pathname = file ? siblingDocumentPath(location.pathname, page.id, sibling.id) : undefined
      if (!file || !pathname) continue
      await open(wireframeFileTarget(location, sibling.id, file, pathname))
      return true
    }
    return false
  }, [siblings, page.id, open, location])
  return { routeIds, openRoute }
}
