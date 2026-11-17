import { useApps } from '../../../facades/apps/hooks'
import { appText } from '../../../i18n/apps'
import { CATALOGUE_GRID_CLASS } from '../../shared/catalogue/catalogue-grid'
import { Section } from '../../shared/PageBody'
import { AppCard } from './AppCard'

/**
 * Apps › Verified by Nessie's one group drawn from the store rather than by
 * hand: catalogue apps Nessie made or reviewed that have no Integrations card
 * (Xero, Brave Search, every API app). The server decides which those are
 * (`GET /api/apps?vouched=true`); each is the store's own card and opens the
 * app's own page. Nothing to list is no group at all.
 */
export const VouchedAppsSection = () => {
  const vouched = useApps({ vouched: true })
  if (vouched.isError) {
    return (
      <Section title={appText('integrations.moreApps')}>
        <p className="text-sm text-[color:var(--tx2)]" data-testid="integrations-more-apps-error" role="alert">
          {appText('integrations.moreAppsError')}
        </p>
      </Section>
    )
  }
  const apps = vouched.data?.response.apps ?? []
  if (apps.length === 0) return null
  return (
    <Section title={appText('integrations.moreApps')}>
      <div className={CATALOGUE_GRID_CLASS} data-testid="integrations-more-apps">
        {apps.map((app) => <AppCard app={app} key={app.id} />)}
      </div>
    </Section>
  )
}
