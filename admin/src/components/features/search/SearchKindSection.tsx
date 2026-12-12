import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KINDS } from '@nessie/schemas'

import { useEntitySearch, type GlobalSearchMode } from '../../../facades/search/hooks'
import { SectionLabel } from '../../primitives/SectionLabel'
import { EntityCardRow } from './EntityCardRow'
import { hitKey, type SearchHitGroup } from './search-groups'

type SearchKindSectionProps = {
  group: SearchHitGroup
  hasMore: boolean
  mode: GlobalSearchMode
  query: string
  onOpen: (destination: string) => void
}

export const SearchKindSection = ({
  group,
  hasMore,
  mode,
  onOpen,
  query,
}: SearchKindSectionProps) => {
  const { t } = useTranslation('search')
  const [expanded, setExpanded] = useState(false)
  const extra = useEntitySearch(query, mode, {
    kinds: [group.kind],
    perKind: 20,
    enabled: expanded,
  })
  const initialIds = useMemo(() => new Set(group.hits.map(hitKey)), [group.hits])
  const extraHits = extra.hits.filter((hit) => !initialIds.has(hitKey(hit)))
  const label = t(KINDS[group.kind].labelKey)
  const canLoadMore = expanded ? extra.hasMore : hasMore
  const failed = extra.invalidCursor || extra.errorMessage

  return (
    <section className="space-y-1">
      <SectionLabel as="h2" className="px-3">{label}</SectionLabel>
      <div className="space-y-0.5">
        {group.hits.map((hit) => (
          <EntityCardRow
            hit={hit}
            key={hitKey(hit)}
            onOpen={hit.card.destination ? () => onOpen(hit.card.destination as string) : undefined}
            query={query}
          />
        ))}
        {extraHits.map((hit) => (
          <EntityCardRow
            hit={hit}
            key={hitKey(hit)}
            onOpen={hit.card.destination ? () => onOpen(hit.card.destination as string) : undefined}
            query={query}
          />
        ))}
        {extra.invalidCursor ? (
          <p className="px-3 py-2 text-sm text-[color:var(--danger-text)]">
            {t('expired')}{' '}
            <button className="admin-link" onClick={extra.restart} type="button">{t('restartSearch')}</button>
          </p>
        ) : extra.errorMessage ? (
          <p className="px-3 py-2 text-sm text-[color:var(--danger-text)]">{extra.errorMessage}</p>
        ) : null}
        {canLoadMore && !failed ? (
          <div className="px-3 pt-1">
            <button
              className="admin-button admin-button-secondary"
              disabled={extra.isLoading || extra.isFetchingMore}
              onClick={() => expanded ? extra.loadMore() : setExpanded(true)}
              type="button"
            >
              {extra.isLoading || extra.isFetchingMore ? t('searching') : t('moreKind', { kind: label })}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  )
}
