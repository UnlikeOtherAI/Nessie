import type { AppCategory } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useApps } from '../../../facades/apps/hooks'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import { useTabParam } from '../../../navigation/useTabParam'
import {
  APP_FILTER_ORDER,
  buildCategorySections,
  catalogueEmptyMessage,
  catalogueMatchTotal,
  filterApps,
  installedShelf,
  readStoredAppFilter,
  searchTruncationNote,
  visibleShelves,
  writeStoredAppFilter,
  type AppFilter,
} from './app-catalogue-view'
import { describeSearchResults, isAppSearchActive } from './app-search'

export function useAppCatalogue(query: string) {
  const [activeCategory, setActiveCategory] = useState<AppCategory | null>(null)
  const [storedFilter, setStoredFilter] = useState(readStoredAppFilter)

  const debouncedQuery = useDebouncedValue(query, 150)
  const [filter, selectFilter] = useTabParam('filter', APP_FILTER_ORDER, storedFilter)
  const catalogue = useApps({
    category: activeCategory ?? undefined,
    installed: filter === 'installed',
    query: isAppSearchActive(debouncedQuery) ? debouncedQuery : undefined,
  })

  const { data, isError, isPending } = catalogue
  const response = data?.response
  const shownQuery = data?.applied.query ?? ''
  const shownFilter: AppFilter = data?.applied.installed === true ? 'installed' : 'all'
  const searching = isAppSearchActive(shownQuery)

  const results = useMemo(
    () => (searching ? describeSearchResults(response?.apps ?? [], shownQuery) : []),
    [response, searching, shownQuery],
  )
  const sections = useMemo(
    () => (searching ? [] : buildCategorySections(response?.apps ?? [], response?.categories ?? [])),
    [response, searching],
  )
  const shelves = useMemo(() => visibleShelves(sections, activeCategory), [sections, activeCategory])
  const featured = useMemo(
    () => (searching || activeCategory || shownFilter === 'installed' ? [] : filterApps(response?.featured ?? [], shownFilter)),
    [response, shownFilter, searching, activeCategory],
  )
  const installedFlatShelf = useMemo(
    () => installedShelf(response?.apps ?? [], response?.installedCount ?? 0),
    [response],
  )
  const flatInstalled = shownFilter === 'installed' && activeCategory === null
  const matchTotal = catalogueMatchTotal(response?.categories ?? [])

  const setFilter = (next: AppFilter) => {
    writeStoredAppFilter(next)
    setStoredFilter(next)
    selectFilter(next)
  }

  const empty = searching
    ? results.length === 0
    : flatInstalled
      ? installedFlatShelf.apps.length === 0
      : shelves.length === 0
  const emptyModel = catalogueEmptyMessage({
    filter: shownFilter,
    query: shownQuery,
    totalCount: response?.totalCount ?? 0,
  })
  const truncation = searchTruncationNote(results.length, matchTotal)

  return {
    activeCategory, setActiveCategory, filter, setFilter, response, sections, empty, emptyModel,
    isError, isPending, results, searching, truncation, matchTotal, shownQuery, shownFilter,
    flatInstalled, installedFlatShelf, featured, shelves,
    catalogue,
  }
}
