import { useState } from 'react'
import { nessieAppsTotal, useNessieApps } from '../../../facades/apps/hooks'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import { appText } from '../../../i18n/apps'
import { CatalogueSearchInput } from '../../shared/catalogue/CatalogueSearchInput'
import { CatalogueShelf } from '../../shared/catalogue/CatalogueShelf'
import { Section } from '../../shared/PageBody'
import { AppCard } from './AppCard'
import { sectionRemainingLabel } from './app-catalogue-view'

/**
 * Apps › Verified by Nessie's group drawn from the store rather than by hand:
 * every app in Nessie's manifest, the API apps, built-ins and the connectors
 * Nessie reviewed alike. The server searches and pages it
 * (`GET /api/v1/integrations/apps?vouched=true`); each is the store's own card and opens the
 * app's own page.
 */
export const VouchedAppsSection = () => {
  const [query, setQuery] = useState('')
  const debouncedQuery = useDebouncedValue(query, 150)
  const pages = useNessieApps(debouncedQuery)
  const first = pages.data?.pages[0]
  const apps = pages.data?.pages.flatMap((page) => page.apps) ?? []
  const total = first ? nessieAppsTotal(first) : 0
  // The searched-for words of the answer on screen, which can trail what is being typed.
  const answered = pages.data && !pages.isPlaceholderData ? debouncedQuery.trim() : null

  if (pages.isError && !pages.data) {
    return (
      <Section title={appText('integrations.moreApps')}>
        <p className="text-sm text-[color:var(--tx2)]" data-testid="integrations-more-apps-error" role="alert">
          {appText('integrations.moreAppsError')}
        </p>
      </Section>
    )
  }
  // Nothing in the manifest on this instance is no group at all; an empty search still shows its field.
  if (first && total === 0 && debouncedQuery.trim() === '') return null
  return (
    <Section
      description={first ? appText('integrations.moreAppsCount', { count: total }) : undefined}
      title={appText('integrations.moreApps')}
    >
      <div className="flex max-w-md">
        <CatalogueSearchInput
          ariaLabel={appText('integrations.moreAppsSearch')}
          clearLabel={appText('catalogue.clearSearch')}
          onChange={setQuery}
          placeholder={appText('integrations.moreAppsSearchPlaceholder')}
          testIdPrefix="integrations-more-apps"
          value={query}
        />
      </div>
      {answered && apps.length === 0 ? (
        <p className="text-sm text-[color:var(--tx2)]" data-testid="integrations-more-apps-empty">
          {appText('integrations.moreAppsEmpty', { query: answered })}
        </p>
      ) : (
        <CatalogueShelf
          errorMessage={pages.isFetchNextPageError ? appText('integrations.moreAppsError') : null}
          errorTestId="integrations-more-apps-page-error"
          heading={null}
          id="integrations-more-apps"
          loadMore={pages.hasNextPage ? {
            disabled: pages.isFetchingNextPage,
            label: pages.isFetchingNextPage ? appText('catalogue.loading') : sectionRemainingLabel(apps.length, total),
            onLoadMore: () => void pages.fetchNextPage(),
            testId: 'integrations-more-apps-load-more',
          } : null}
          testId="integrations-more-apps"
        >
          {apps.map((app) => <AppCard app={app} key={app.id} />)}
        </CatalogueShelf>
      )}
    </Section>
  )
}
