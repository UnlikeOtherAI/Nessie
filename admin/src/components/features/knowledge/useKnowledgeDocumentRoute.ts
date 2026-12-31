import { useKnowledgeBack } from './useKnowledgeBack'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useCallback, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { knowledgeKeys } from '../../../facades/knowledge/keys'
import { useLocation } from 'react-router-dom'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import {
  isKnowledgeAncestorPath,
  knowledgeDocumentPath,
  readKnowledgeDocumentPath,
} from '../../../navigation/knowledge-document-path'
import type { KnowledgeNavigation } from './useKnowledgeNavigation'
import { cleanKnowledgeDocumentSearch } from './knowledge-document-search'

/** The Finder and the router share one drill path, including its open document. */
export const useKnowledgeDocumentRoute = (
  navigation: KnowledgeNavigation,
  pages: KnowledgePageRecord[],
  refreshPages: () => Promise<unknown>,
  sharedItem: boolean,
  itemPending: boolean,
) => {
  const location = useLocation()
  const queryClient = useQueryClient()
  const navigate = useOpenRoute()
  const returnToPrevious = useKnowledgeBack()
  const live = useRef({ location, navigate, navigation, pages, sharedItem, returnToPrevious })
  live.current = { location, navigate, navigation, pages, sharedItem, returnToPrevious }
  const restored = useRef<string | null>(null)
  const refreshed = useRef<string | null>(null)

  const write = useCallback((path: string[], spaceId?: string, replace = false) => {
    const current = live.current
    const space = spaceId ?? current.navigation.selectedSpaceId
    if (!space) return
    // Agent detail embeds keep their own tab; the full Docs surface owns URLs.
    // Still strip stale wireframe query params when closing or deleting an open wireframe.
    if (!/^\/(knowledge-base|projects\/[^/]+\/docs)(\/|$)/.test(current.location.pathname)) {
      const currentSearch = new URLSearchParams(current.location.search)
      const wfPackage = currentSearch.get('wfPackage')
      const nextPageId = path.at(-1)
      if ((wfPackage && wfPackage !== nextPageId) || (currentSearch.has('wfFile') && !nextPageId)) {
        const query = cleanKnowledgeDocumentSearch(current.location.search, wfPackage ?? undefined, nextPageId)
        void current.navigate(
          { pathname: current.location.pathname, search: query ? `?${query}` : '' },
          { replace: true },
        )
      }
      return
    }
    const ownerPath = current.location.pathname.startsWith('/knowledge-base/agents/')
      && current.navigation.selectedSpaceId !== space ? '/knowledge-base' : current.location.pathname
    const pathname = current.sharedItem && !spaceId && path.length === 0
      ? '/knowledge-base/shared-with-me' : knowledgeDocumentPath(ownerPath, space, path)
    const currentPath = readKnowledgeDocumentPath(current.location.pathname)
    const query = cleanKnowledgeDocumentSearch(current.location.search, currentPath?.at(-1), path.at(-1))
    if (pathname === current.location.pathname && (query ? `?${query}` : '') === current.location.search) return
    // A cold link has no folder to pop to. Replace it with the entitled
    // parent so that browser Back cannot immediately reopen this detail.
    const backToAncestor = currentPath && space === current.navigation.selectedSpaceId
      && isKnowledgeAncestorPath(currentPath, path)
    const search = query ? `?${query}` : ''
    if (!replace && backToAncestor && current.returnToPrevious(pathname + search)) return
    void current.navigate({ pathname, search }, {
      replace: replace || Boolean(backToAncestor),
      state: replace && current.location.state?.interfaceChatOriginKey
        ? { interfaceChatOriginKey: current.location.state.interfaceChatOriginKey } : undefined,
    })
  }, [])

  useEffect(() => {
    const legacyFolder = new URLSearchParams(location.search).get('folder')
    const routePath = readKnowledgeDocumentPath(location.pathname) ?? (legacyFolder ? [legacyFolder] : null)
    if (!routePath || itemPending) return
    const last = routePath.at(-1)
    const selectedSpace = navigation.selectedSpaceId
    if (!last || !selectedSpace) return
    const routeSpace = /\/spaces\/([^/]+)/.exec(location.pathname)?.[1]
    if (routeSpace && routeSpace !== selectedSpace) return
    const target = pages.find((page) => page.id === last)
    if (!target) {
      // A live exact-row read already established page entitlement. Re-reading
      // the whole space cannot add access beyond that exact entitlement read.
      if (queryClient.getQueryData(knowledgeKeys.page(last)) === null
        || queryClient.getQueryData(knowledgeKeys.pageDirectory(last)) !== undefined) return
      // A newly saved page can be absent from a still-fresh visited directory.
      // Re-read that entitled list once per arrival; refusal keeps it closed.
      const arrival = `${location.key}:${selectedSpace}`
      if (refreshed.current !== arrival) {
        refreshed.current = arrival
        void refreshPages().catch(() => {
          // The existing query error state owns a failed or refused read.
        })
      }
      return
    }
    if (target.spaceId !== selectedSpace) return
    // Resolve current parents from entitled data: a saved link survives a move.
    const byId = new Map(pages.map((page) => [page.id, page]))
    const path: string[] = []
    const visited = new Set<string>()
    let page: KnowledgePageRecord | undefined = target
    while (page && !visited.has(page.id)) {
      visited.add(page.id)
      path.unshift(page.id)
      page = page.parentPageId ? byId.get(page.parentPageId) : undefined
    }
    // A move updates the entitled listing without changing the address first.
    // Include the resolved ancestry so that move corrects the saved URL too.
    const restorationKey = `${location.pathname}:${legacyFolder ?? ''}:${path.join('/')}`
    if (restored.current === restorationKey) return
    restored.current = restorationKey
    if (target.kind === 'folder') navigation.browseTo(path)
    else navigation.openPagePath(path)
    if (legacyFolder || path.join('/') !== routePath.join('/')) write(path, target.spaceId, true)
  }, [itemPending, location.key, location.pathname, location.search, navigation, pages, queryClient,
    refreshPages, write])

  // Browser Back to the space is a real close, even though the provider lives on.
  useEffect(() => {
    if (readKnowledgeDocumentPath(location.pathname) || new URLSearchParams(location.search).has('folder')) return
    if (restored.current !== null) live.current.navigation.browseTo([])
    restored.current = null
  }, [location.pathname, location.search])

  const browseTo = useCallback((path: string[]) => {
    live.current.navigation.browseTo(path)
    write(path)
  }, [write])
  const selectSpace = useCallback((spaceId: string) => {
    live.current.navigation.selectSpace(spaceId)
    write([], spaceId)
  }, [write])
  const openPagePath = useCallback((path: string[]) => {
    live.current.navigation.openPagePath(path)
    write(path)
  }, [write])
  const openPageDeepLink = useCallback((input: { pageId: string; spaceId: string; replace?: boolean }) => {
    const current = live.current
    if (!/^\/(knowledge-base|projects\/[^/]+\/docs)(\/|$)/.test(current.location.pathname)) {
      current.navigation.openPageDeepLink(input)
      return
    }
    // Restore the entitled ancestry before opening the reader. Opening just
    // the leaf first would let its later folder stages cover it on phones.
    if (current.navigation.selectedSpaceId !== input.spaceId || current.navigation.activeProductView) {
      current.navigation.selectSpace(input.spaceId)
    }
    write([input.pageId], input.spaceId, input.replace ?? false)
  }, [write])
  const openRootPage = useCallback((id: string) => openPagePath([id]), [openPagePath])
  const drillTo = useCallback((depth: number, id: string) => {
    openPagePath([...live.current.navigation.readPagePath().slice(0, depth + 1), id])
  }, [openPagePath])
  const popTo = useCallback((depth: number) => {
    const path = live.current.navigation.readPagePath().slice(0, depth)
    const target = live.current.pages.find((page) => page.id === path.at(-1))
    if (target && target.kind !== 'folder') openPagePath(path)
    else browseTo(path)
  }, [browseTo, openPagePath])
  return { browseTo, drillTo, openPageDeepLink, openPagePath, openRootPage, popTo, selectSpace }
}
