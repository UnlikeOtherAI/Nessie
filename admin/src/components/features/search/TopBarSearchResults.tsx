import { useTranslation } from 'react-i18next'
import { KINDS, type EntitySearchHit } from '@nessie/schemas'

import type { EntitySearchState, GlobalSearchMode } from '../../../facades/search/hooks'
import { EntityCardRow } from './EntityCardRow'
import { SearchCoverage } from './SearchCoverage'
import type { SearchHitGroup } from './search-groups'

type TopBarSearchResultsProps = {
  activeIndex: number
  groups: readonly SearchHitGroup[]
  id: string
  mode: GlobalSearchMode
  onActivate: (index: number) => void
  onOpen: (hit: EntitySearchHit) => void
  onSeeAll: () => void
  results: Pick<EntitySearchState, 'appliedQuery' | 'coverage' | 'errorMessage' | 'isLoading'>
}

export const TopBarSearchResults = ({
  activeIndex,
  groups,
  id,
  mode,
  onActivate,
  onOpen,
  onSeeAll,
  results,
}: TopBarSearchResultsProps) => {
  const { t: shellT } = useTranslation('shell')
  const { t: searchT } = useTranslation('search')
  let flatIndex = -1

  return (
    <div className="admin-topbar-results" id={id} role="listbox">
      <p className="px-3 pb-2 pt-1 text-xs text-[color:var(--tx3)]">
        {mode === 'semantic' ? searchT('semanticHelp') : searchT('fulltextHelp')}
      </p>
      {results.errorMessage && groups.length === 0 ? (
        <p className="px-3 py-4 text-sm text-[color:var(--danger)]">{results.errorMessage}</p>
      ) : groups.length === 0 ? (
        <p className="px-3 py-4 text-sm text-[color:var(--tx3)]">
          {results.isLoading ? searchT('searching') : searchT('noResults')}
        </p>
      ) : (
        <>
          {results.errorMessage ? (
            <p className="px-3 pb-2 text-xs text-[color:var(--danger)]">
              {shellT('search.partialError', { error: results.errorMessage })}
            </p>
          ) : null}
          {groups.map((group) => (
            <div key={group.kind} role="presentation">
              <p
                className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--tx3)]"
                role="presentation"
              >
                {searchT(KINDS[group.kind].labelKey)}
              </p>
              {group.hits.map((hit) => {
                flatIndex += 1
                const index = flatIndex
                return (
                  <div
                    className={index === activeIndex ? 'rounded-lg bg-[color:var(--overlay-weak)]' : ''}
                    key={`${hit.card.ref.kind}:${hit.card.ref.id}`}
                    onMouseEnter={() => onActivate(index)}
                    role="presentation"
                  >
                    <EntityCardRow
                      hit={hit}
                      onOpen={() => onOpen(hit)}
                      option={{ id: `${id}-option-${index}`, selected: index === activeIndex }}
                      query={results.appliedQuery}
                      size={28}
                    />
                  </div>
                )
              })}
            </div>
          ))}
          <SearchCoverage compact coverage={results.coverage} />
          <button
            className="admin-topbar-result justify-center text-xs font-medium text-[color:var(--accent)]"
            onClick={onSeeAll}
            type="button"
          >
            {shellT('search.seeAllResults')}
          </button>
        </>
      )}
    </div>
  )
}
