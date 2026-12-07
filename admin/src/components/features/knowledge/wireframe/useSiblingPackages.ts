import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { WireframeRouteIndexSchema, type WireframeRouteIndex } from '@nessie/schemas'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useKnowledgePages, type KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../../facades/knowledge/keys'
import type { ApiClient } from '../../../../lib/api-client'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { wireframeFileTarget } from './file-route'
import { siblingDocumentPath } from './sibling-route'

const routeQuery = (api: ApiClient, id: string) => ({
  queryKey: knowledgeKeys.packageRoutes(id),
  queryFn: async (): Promise<WireframeRouteIndex | null> => {
    try {
      return await api.get(`/api/knowledge-base/pages/${encodeURIComponent(id)}/package/routes`, WireframeRouteIndexSchema)
    } catch (error) {
      if (error instanceof ApiClientError && (error.status === 403 || error.status === 404)) return null
      throw error
    }
  },
})

const availableIndexes = (results: UseQueryResult<WireframeRouteIndex | null>[]) =>
  results.map(result => result.isSuccess ? result.data : null)

const inSameFolder = (index: WireframeRouteIndex | null, page: KnowledgePageRecord): index is WireframeRouteIndex =>
  index !== null && index.spaceId === page.spaceId && index.parentPageId === page.parentPageId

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
  const currentLocation = useRef<typeof location | null>(location)
  useLayoutEffect(() => {
    currentLocation.current = location
    return () => { currentLocation.current = null }
  }, [location])
  const summaries = useKnowledgePages(page.spaceId).data
  const siblingIds = useMemo(() => (summaries ?? [])
    .filter(row => row.kind === 'package' && row.parentPageId === page.parentPageId && row.id !== page.id)
    .map(row => row.id), [summaries, page.id, page.parentPageId])
  const indexes = useQueries({
    queries: siblingIds.map(id => ({ ...routeQuery(api, id), staleTime: 30_000 })),
    combine: availableIndexes,
  })
  const routeIds = useMemo(() => indexes.flatMap(index =>
    inSameFolder(index, page) ? index.routes.map(route => route.id) : []), [indexes, page])
  const openRoute = useCallback(async (routeId: string): Promise<boolean> => {
    for (const [position, id] of siblingIds.entries()) {
      const index = indexes[position] ?? null
      if (!inSameFolder(index, page) || !index.routes.some(route => route.id === routeId)) continue
      const pathname = siblingDocumentPath(location.pathname, page.id, id)
      if (!pathname) return false
      // A menu can outlive the sibling's route, folder, or access grant.
      const current = await cache.fetchQuery({ ...routeQuery(api, id), staleTime: 0 }).catch(() => null)
      if (currentLocation.current !== location) return false
      if (!inSameFolder(current, page)) continue
      const file = current.routes.find(route => route.id === routeId)?.file
      if (!file) continue
      await open(wireframeFileTarget(location, id, file, pathname))
      return true
    }
    return false
  }, [api, cache, indexes, siblingIds, page, open, location])
  return { routeIds, openRoute }
}
