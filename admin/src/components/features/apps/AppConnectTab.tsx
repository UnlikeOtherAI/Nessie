import { SHOPIFY_ADMIN_CATALOG_ID, type AppDetailRecord } from '@nessie/schemas'
import { Link } from 'react-router-dom'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { DEEP_WATER_PRODUCT_SLUG } from '../../../facades/deep-water/hooks'
import { AppConnectionGuide } from './AppConnectionGuide'
import { Section } from '../../shared/PageBody'
import { AppBoardSourceAction } from './AppBoardSourceAction'
import { appUnavailableExplanation } from './app-card-presentation'
import type { AppConnectScopeChoice } from './app-connect-scope'
import { appDetailCta } from './app-detail-view'
import { appText } from '../../../i18n/apps'

type AppConnectTabProps = {
  app: AppDetailRecord
  /** Opens the connect review on the audience the row names. */
  onConnect: (scope: AppConnectScopeChoice) => void
}

const linkClass = 'text-[color:var(--lnk)] hover:underline'

/**
 * Connect: who a connection is for, said in words before anybody presses
 * anything — for you, for a project or channel, or for the company. Each row
 * opens the same review dialog, already on its audience; the company row says
 * who connects for everyone, because nobody does that from here.
 */
export const AppConnectTab = ({ app, onConnect }: AppConnectTabProps) => {
  const administers = useIsOrganizationAdmin()
  const cta = appDetailCta(app)
  const blocked = appUnavailableExplanation(app)
  const deepWater = app.slug === DEEP_WATER_PRODUCT_SLUG

  if (!app.availableForNewConnections) {
    return (
      <p className="text-sm text-[color:var(--tx2)]" data-testid="app-connect-blocked">
        {appText('catalog.unavailableForNewConnections')}
      </p>
    )
  }

  // A product switches DeepWater on for a team; its controls are the page's
  // own, above the tabs, so this tab only says where they are.
  if (deepWater) {
    return (
      <div className="grid gap-6" data-testid="app-connect">
        <p className="text-sm text-[color:var(--tx2)]" data-testid="app-connect-product">
          {appText('connect.deepWaterProduct')}
        </p>
      </div>
    )
  }

  const canConnect = cta.kind === 'connect'
  return (
    <div className="grid gap-6" data-testid="app-connect">
      <AppConnectionGuide appSlug={app.slug} />
      {!canConnect && blocked ? (
        <p className="text-sm text-[color:var(--tx2)]" data-testid="app-connect-blocked">{blocked.text}</p>
      ) : null}
      <Section
        description={appText('connect.forYouDescription')}
        title={appText('connect.forYou')}
      >
        <div>
          <button
            className="admin-button admin-button-primary"
            data-testid="app-connect-for-you"
            disabled={!canConnect}
            onClick={() => onConnect('user')}
            type="button"
          >
            {appText('connect.connectForYou')}
          </button>
        </div>
      </Section>
      {app.id !== SHOPIFY_ADMIN_CATALOG_ID && (
        <Section
          description={
            appText('connect.projectChannelDescription')
          }
          title={appText('connect.projectOrChannel')}
        >
          <div>
            <button
              className="admin-button admin-button-secondary"
              data-testid="app-connect-for-a-place"
              disabled={!canConnect}
              onClick={() => onConnect('project')}
              type="button"
            >
              {appText('connect.connectProjectOrChannel')}
            </button>
          </div>
        </Section>
      )}
      {app.setupSurface ? (
        <Section
          description={appText('connect.projectBoardDescription')}
          title={appText('connect.projectBoard')}
        >
          <div><AppBoardSourceAction setupSurface={app.setupSurface} /></div>
        </Section>
      ) : null}
      {app.id !== SHOPIFY_ADMIN_CATALOG_ID && <Section title={appText('connect.company')}>
        <p className="text-sm text-[color:var(--tx2)]">
          {appText('connect.companyDescription')}{' '}
          {administers ? (
            <>
              {appText('connect.companyConnectionsPrefix')}{' '}
              <Link className={linkClass} to="/admin/connections">{appText('connect.companyConnections')}</Link>.
            </>
          ) : (
            appText('connect.askCompanyAdmin')
          )}
        </p>
      </Section>}
    </div>
  )
}
