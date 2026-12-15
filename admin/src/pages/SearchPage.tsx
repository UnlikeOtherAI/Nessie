import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { SearchCoverage } from '../components/features/search/SearchCoverage'
import { SearchKindSection } from '../components/features/search/SearchKindSection'
import { SearchModeToggle } from '../components/features/search/SearchModeToggle'
import { groupSearchHits } from '../components/features/search/search-groups'
import {
  GLOBAL_SEARCH_MODES,
  readStoredSearchMode,
  useEntitySearch,
  writeStoredSearchMode,
} from '../facades/search/hooks'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTabParam } from '../navigation/useTabParam'
import { Icon } from '../components/primitives/icons'
import { ScreenHeader } from '../components/shared/ScreenHeader'

export const SearchPage = () => {
  const { t } = useTranslation('search')
  const navigate = useOpenRoute()
  const [searchParams, setSearchParams] = useSearchParams()
  const [storedMode] = useState(readStoredSearchMode)
  const fallbackMode = searchParams.get('mode') === 'text' ? 'fulltext' : storedMode
  const [mode, selectMode] = useTabParam('mode', GLOBAL_SEARCH_MODES, fallbackMode)
  const query = (searchParams.get('query') ?? '').slice(0, 200)
  const results = useEntitySearch(query, mode)
  const active = query.trim().length >= 2
  const groups = useMemo(() => groupSearchHits(results.hits), [results.hits])

  const updateQuery = (nextQuery: string) => {
    const next = new URLSearchParams(searchParams)
    if (nextQuery.trim()) next.set('query', nextQuery)
    else next.delete('query')
    setSearchParams(next, { replace: true })
  }

  const updateMode = (nextMode: typeof mode) => {
    writeStoredSearchMode(nextMode)
    selectMode(nextMode)
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('title')} />

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="border-b border-[color:var(--sep)] px-[var(--page-gutter)] py-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <div className="relative min-w-0 flex-1 text-sm">
              <span className="pointer-events-none absolute left-3 top-1/2 flex -translate-y-1/2 text-[color:var(--tx3)]">
                <Icon name="search" size="sm" />
              </span>
              <input
                autoFocus
                className="admin-input admin-input-search w-full overflow-hidden text-ellipsis"
                maxLength={200}
                onChange={(event) => updateQuery(event.target.value)}
                placeholder={t('placeholder')}
                type="search"
                value={query}
              />
            </div>
            <SearchModeToggle mode={mode} onChange={updateMode} />
          </div>
          <p className="mt-3 text-xs text-[color:var(--tx3)]">
            {mode === 'semantic' ? t('semanticHelp') : t('fulltextHelp')}
          </p>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-[var(--page-gutter)] py-5">
          {!active ? (
            <p className="px-3 text-sm text-[color:var(--tx3)]">{t('enterQuery')}</p>
          ) : results.isLoading && groups.length === 0 ? (
            <p className="px-3 text-sm text-[color:var(--tx3)]">{t('searching')}</p>
          ) : (
            <>
              {results.invalidCursor ? (
                <p className="px-3 text-sm text-[color:var(--danger-text)]">
                  {t('expired')}{' '}
                  <button className="admin-link" onClick={results.restart} type="button">
                    {t('restartSearch')}
                  </button>
                </p>
              ) : results.errorMessage ? (
                <p className="px-3 text-sm text-[color:var(--danger-text)]">{results.errorMessage}</p>
              ) : null}
              <SearchCoverage coverage={results.coverage} />
              {groups.length === 0 && !results.isLoading && !results.errorMessage ? (
                <p className="px-3 text-sm text-[color:var(--tx3)]">{t('noResults')}</p>
              ) : null}
              {groups.map((group) => {
                const coverage = results.coverage.find((entry) => entry.kind === group.kind)
                return (
                  <SearchKindSection
                    group={group}
                    hasMore={(coverage?.state === 'searched' || coverage?.state === 'partial') && coverage.more}
                    key={group.kind}
                    mode={mode}
                    onOpen={navigate}
                    query={results.appliedQuery}
                  />
                )
              })}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
