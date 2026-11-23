import { useTranslation } from 'react-i18next'

import type { GlobalSearchMode, GlobalSearchResults } from '../../../facades/search/hooks'
import { TaskTypeMark } from '../../shared/TaskTypeMark'
import { HighlightedText } from './HighlightedText'
import type { SearchResultItem } from './search-result-items'
import { SearchResultMarker } from './SearchResultMarker'

type TopBarSearchResultsProps = {
  /** Where the field's keyboard cursor stands; the field owns it. */
  activeIndex: number
  /** The listbox's id. Option `n` is `<id>-option-<n>`, which the field points at. */
  id: string
  items: SearchResultItem[]
  mode: GlobalSearchMode
  onActivate: (index: number) => void
  onOpen: (item: SearchResultItem) => void
  onSeeAll: () => void
  results: Pick<GlobalSearchResults, 'appliedQuery' | 'errorMessage' | 'isLoading'>
}

/** The grouped hits under the top bar's search field. */
export const TopBarSearchResults = ({
  activeIndex,
  id,
  items,
  mode,
  onActivate,
  onOpen,
  onSeeAll,
  results,
}: TopBarSearchResultsProps) => {
  const { t: shellT } = useTranslation('shell')
  const { t: searchT } = useTranslation('search')
  let previousSection: string | null = null

  return (
    <div className="admin-topbar-results" id={id} role="listbox">
      <p className="px-3 pb-2 pt-1 text-xs text-[color:var(--tx3)]">
        {mode === 'semantic'
          ? searchT('semanticHelp')
          : searchT('fulltextHelp')}
      </p>
      {results.errorMessage && items.length === 0 ? (
        <p className="px-3 py-4 text-sm text-[color:var(--danger)]">
          {results.errorMessage}
        </p>
      ) : items.length === 0 ? (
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
          {items.map((item, index) => {
            const showHeading = item.section !== previousSection
            previousSection = item.section
            return (
              <div key={item.id} role="presentation">
                {showHeading ? (
                  <p
                    className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--tx3)]"
                    role="presentation"
                  >
                    {searchT(`sections.${item.section.toLowerCase()}`)}
                  </p>
                ) : null}
                <button
                  aria-selected={index === activeIndex}
                  className={[
                    'admin-topbar-result',
                    index === activeIndex ? 'is-active' : '',
                  ].join(' ')}
                  id={`${id}-option-${index}`}
                  onClick={() => onOpen(item)}
                  onMouseEnter={() => onActivate(index)}
                  role="option"
                  type="button"
                >
                  <SearchResultMarker size={28} subject={item.subject} />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-[color:var(--tx)]">
                      {item.taskType ? <TaskTypeMark type={item.taskType} /> : null}
                      <span className="min-w-0 truncate">
                        <HighlightedText query={results.appliedQuery} text={item.primary} />
                      </span>
                    </span>
                    {item.secondary ? (
                      <span className="block truncate text-xs text-[color:var(--tx3)]">
                        <HighlightedText query={results.appliedQuery} text={item.secondary} />
                      </span>
                    ) : null}
                  </span>
                </button>
              </div>
            )
          })}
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
