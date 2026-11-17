import type { AgentStoreAudienceFilter, AgentStoreCategory } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentStoreListings } from '../../../facades/agent-store/hooks'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import { useTabParam } from '../../../navigation/useTabParam'
import { Notice } from '../../primitives/Notice'
import { Skeleton } from '../../primitives/Skeleton'
import { CATALOGUE_GRID_CLASS, useCatalogueShelfPageSize } from '../../shared/catalogue/catalogue-grid'
import { EmptyState } from '../../shared/EmptyState'
import { PageArrival } from '../../shared/PageArrival'
import { AgentListingCard } from './AgentListingCard'
import { AgentStoreAskHr } from './AgentStoreAskHr'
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

/**
 * Agent Store › Browse — every agent this reader can hire, on shelves by
 * category, behind search and the audience strip, with the Head of HR under
 * them for a job none of them fits.
 *
 * The page never narrates data it is not showing: while a request is in flight
 * the previous cards stay painted, so the results line, the empty state and the
 * counts all read from `data.applied` — the request the cards answer.
 */
export const AgentStoreCatalogue = ({ onPublishAgent }: AgentStoreCatalogueProps) => {
  const { t } = useTranslation('agentStore')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [activeCategory, setActiveCategory] = useState<AgentStoreCategory | null>(null)
  // 150 ms is below the threshold where typing feels laggy and above the rate
  // at which re-requesting would churn.
  const debouncedQuery = useDebouncedValue(query, 150)
  const [audience, selectAudience] = useTabParam('audience', AGENT_STORE_AUDIENCE_ORDER, 'all')
  const { data, isError, isPending } = useAgentStoreListings({
    audience,
    category: activeCategory ?? undefined,
    query: isAgentStoreSearchActive(debouncedQuery) ? debouncedQuery : undefined,
  })
  const pageSize = useCatalogueShelfPageSize()

  // Everything below describes the response on screen, not the input in hand.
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
  // A search covers the agents Nessie provides too, so "sales" finds the Sales Director.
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

          {isPending ? (
            <Skeleton className="mt-10" variant="board" />
          ) : isError ? (
            // Never let a failed load render as "nothing is published" — that
            // is a different fact with a different next move.
            <Notice className="mt-8" data-testid="agent-store-load-error" role="alert" tone="danger">
              {t('store.loadError')}
            </Notice>
          ) : empty ? (
            <div className="mt-8" data-testid="agent-store-empty">
              <EmptyState
                action={emptyKind === 'nothing' ? (
                  <button
                    className="admin-button admin-button-primary"
                    data-testid="agent-store-empty-publish"
                    onClick={onPublishAgent}
                    type="button"
                  >
                    {t('store.publishAgent')}
                  </button>
                ) : (
                  <button
                    className="admin-button admin-button-secondary"
                    data-testid="agent-store-empty-reset"
                    onClick={emptyKind === 'query' ? () => setQuery('') : showEverything}
                    type="button"
                  >
                    {emptyKind === 'query' ? t('store.clearSearch') : t('store.showEverything')}
                  </button>
                )}
              >
                {emptyMessage[emptyKind]}
              </EmptyState>
              <div className="mt-6 flex justify-center">
                <AgentStoreAskHr nothingListed={emptyKind === 'nothing'} />
              </div>
            </div>
          ) : searching ? (
            <>
              <AgentStoreProvided keys={providedMatches} />
              {results.length === 0 ? null : (
                <div className="mt-6" data-testid="agent-store-search-results">
                  <div className="mb-4">
                    <p className="text-sm text-[color:var(--tx3)]">
                      {t('store.results', { count: matchTotal, query: shownQuery.trim() })}
                    </p>
                    {matchTotal > results.length ? (
                      <p className="mt-1 text-xs text-[color:var(--tx3)]" data-testid="agent-store-search-capped">
                        {t('store.truncated', { shown: Math.min(results.length, AGENT_STORE_SEARCH_LIMIT) })}
                      </p>
                    ) : null}
                  </div>
                  <div className={CATALOGUE_GRID_CLASS}>
                    {results.map((listing) => (
                      <AgentListingCard key={listing.id} listing={listing} query={shownQuery} />
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {bodyShelves.map((shelf) => (
                <AgentStoreShelf
                  audience={shownAudience}
                  expanded={expanded[shelf.category] === true}
                  key={shelf.category}
                  onToggleExpanded={() =>
                    setExpanded((current) => ({ ...current, [shelf.category]: current[shelf.category] !== true }))}
                  pageSize={pageSize}
                  shelf={shelf}
                  standalone={activeCategory !== null}
                />
              ))}
              {/* Under the shelves, for the person who looked and found nothing that fits. */}
              <div className="mt-8"><AgentStoreAskHr /></div>
            </>
          )}
          {/* What Nessie provides to hire, then what already comes with it,
              under what people published. A search shows the matching
              provided agents above its results instead. */}
          {searching || isPending ? null : <AgentStoreProvided />}
          {searching || isPending ? null : <AgentStoreBuiltIn />}
        </div>
      </PageArrival>
    </div>
  )
}
