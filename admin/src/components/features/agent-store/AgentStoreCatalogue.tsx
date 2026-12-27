import type { AgentStoreAudienceFilter, AgentStoreCategory } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentStoreListings } from '../../../facades/agent-store/hooks'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import { useTabParam } from '../../../navigation/useTabParam'
import { Button } from '../../primitives/Button'
import { useCatalogueShelfPageSize } from '../../shared/catalogue/catalogue-grid'
import { EmptyState } from '../../shared/EmptyState'
import { PageArrival } from '../../shared/PageArrival'
import { CatalogueBrowse, useShelfExpansion } from '../apps/CatalogueChrome'
import { AgentListingCard } from './AgentListingCard'
import { AgentStoreBuiltIn } from './AgentStoreBuiltIn'
import { AgentStoreProvided, useProvidedRecruitMatches } from './AgentStoreProvided'
import { AgentStoreShelf } from './AgentStoreShelf'
import { AgentStoreToolbar } from './AgentStoreToolbar'
import {
  AGENT_STORE_AUDIENCE_ORDER,
  AGENT_STORE_SEARCH_LIMIT,
  agentStoreEmptyKind,
  agentStoreMatchTotal,
  buildAgentStoreShelves,
  isAgentStoreSearchActive,
  visibleAgentStoreShelves,
  type AgentStoreEmptyKind,
} from './agent-store-view'

type AgentStoreCatalogueProps = {
  /** Opens the agent picker; the page owns the dialog. */
  onPublishAgent: () => void
}

export const AgentStoreCatalogue = ({ onPublishAgent }: AgentStoreCatalogueProps) => {
  const { t } = useTranslation('agentStore')
  const [query, setQuery] = useState('')
  const { isExpanded, toggleExpanded } = useShelfExpansion()
  const [activeCategory, setActiveCategory] = useState<AgentStoreCategory | null>(null)
  const debouncedQuery = useDebouncedValue(query, 150)
  const [audience, selectAudience] = useTabParam('audience', AGENT_STORE_AUDIENCE_ORDER, 'all')
  const { data, isError, isPending, refetch } = useAgentStoreListings({
    audience,
    category: activeCategory ?? undefined,
    query: isAgentStoreSearchActive(debouncedQuery) ? debouncedQuery : undefined,
  })
  const pageSize = useCatalogueShelfPageSize()

  const response = data?.response
  const shownQuery = data?.applied.query ?? ''
  const shownAudience: AgentStoreAudienceFilter = data?.applied.audience ?? 'all'
  const searching = isAgentStoreSearchActive(shownQuery)
  const shelves = useMemo(
    () => buildAgentStoreShelves(response?.listings ?? [], response?.categories ?? []),
    [response],
  )
  const bodyShelves = useMemo(
    () => (searching ? [] : visibleAgentStoreShelves(shelves, activeCategory)),
    [shelves, activeCategory, searching],
  )
  const results = searching ? response?.listings ?? [] : []
  const matchTotal = agentStoreMatchTotal(response?.categories ?? [])
  const providedMatches = useProvidedRecruitMatches(shownQuery)
  const empty = searching ? results.length === 0 && providedMatches.length === 0 : bodyShelves.length === 0
  const emptyKind = agentStoreEmptyKind({
    audience: shownAudience,
    category: activeCategory,
    query: shownQuery,
    totalVisible: response?.audienceCounts.all ?? 0,
  })
  const emptyMessage: Record<AgentStoreEmptyKind, string> = {
    category: t('store.emptyCategory'),
    global: t('store.emptyGlobal'),
    nothing: t('store.emptyNothing'),
    organization: t('store.emptyOrganization'),
    query: t('store.emptyQuery', { query: shownQuery.trim() }),
    team: t('store.emptyTeam'),
  }
  const showEverything = () => {
    setQuery('')
    setActiveCategory(null)
    selectAudience('all')
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-[color:var(--main)]">
      <PageArrival>
        <div className="admin-content-page-stack py-6">
          <AgentStoreToolbar
            activeCategory={activeCategory}
            audience={audience}
            audienceCounts={response?.audienceCounts ?? null}
            onAudienceChange={selectAudience}
            onQueryChange={setQuery}
            onSelectCategory={setActiveCategory}
            query={query}
            shelves={shelves}
          />

          <CatalogueBrowse
            empty={empty}
            emptyContent={(
              <EmptyState
                action={emptyKind === 'nothing' ? (
                  <Button data-testid="agent-store-empty-publish" onClick={onPublishAgent} variant="primary">
                    {t('store.publishAgent')}
                  </Button>
                ) : (
                  <Button
                    data-testid="agent-store-empty-reset"
                    onClick={emptyKind === 'query' ? () => setQuery('') : showEverything}
                    variant="secondary"
                  >
                    {emptyKind === 'query' ? t('store.clearSearch') : t('store.showEverything')}
                  </Button>
                )}
              >
                {emptyMessage[emptyKind]}
              </EmptyState>
            )}
            emptyTestId="agent-store-empty"
            errorLabel={t('store.loadError')}
            errorTestId="agent-store-load-error"
            isError={isError}
            isPending={isPending}
            onRetry={() => void refetch()}
            searchBeforeGrid={<AgentStoreProvided keys={providedMatches} />}
            searchCappedLabel={matchTotal > results.length
              ? t('store.truncated', { shown: Math.min(results.length, AGENT_STORE_SEARCH_LIMIT) })
              : null}
            searchCappedTestId="agent-store-search-capped"
            searchGrid={results.map((listing) => (
              <AgentListingCard key={listing.id} listing={listing} query={shownQuery} />
            ))}
            searchHasResults={results.length > 0}
            searching={searching}
            searchResultsLabel={t('store.results', { count: matchTotal, query: shownQuery.trim() })}
            searchResultsTestId="agent-store-search-results"
          >
            {bodyShelves.map((shelf) => (
              <AgentStoreShelf
                audience={shownAudience}
                expanded={isExpanded(shelf.category)}
                key={shelf.category}
                onToggleExpanded={() => toggleExpanded(shelf.category)}
                pageSize={pageSize}
                shelf={shelf}
                standalone={activeCategory !== null}
              />
            ))}
          </CatalogueBrowse>
          {searching || isPending ? null : <AgentStoreProvided />}
          {searching || isPending ? null : <AgentStoreBuiltIn />}
        </div>
      </PageArrival>
    </div>
  )
}
