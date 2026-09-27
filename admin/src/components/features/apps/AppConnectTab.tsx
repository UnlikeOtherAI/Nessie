import type { AppDetailRecord } from '@nessie/schemas'
import { Link } from 'react-router-dom'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { DEEP_WATER_PRODUCT_SLUG } from '../../../facades/deep-water/hooks'
import { Section } from '../../shared/PageBody'
import { AppBoardSourceAction } from './AppBoardSourceAction'
import { appUnavailableExplanation } from './app-card-presentation'
import type { AppConnectScopeChoice } from './app-connect-scope'
import { appDetailCta } from './app-detail-view'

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

  // A product switches DeepWater on for a team; its controls are the page's
  // own, above the tabs, so this tab only says where they are.
  if (deepWater) {
    return (
      <div className="grid gap-6" data-testid="app-connect">
        <p className="text-sm text-[color:var(--tx2)]" data-testid="app-connect-product">
          DeepWater is not connected account by account: a team owner turns it on for the whole team
          with the controls at the top of this page.
        </p>
      </div>
    )
  }

  const canConnect = cta.kind === 'connect'
  return (
    <div className="grid gap-6" data-testid="app-connect">
      {!canConnect && blocked ? (
        <p className="text-sm text-[color:var(--tx2)]" data-testid="app-connect-blocked">{blocked.text}</p>
      ) : null}
      <Section
        description="Only your own conversations. Any agent you talk to can use it for you, and nobody else’s can."
        title="For you"
      >
        <div>
          <button
            className="admin-button admin-button-primary"
            data-testid="app-connect-for-you"
            disabled={!canConnect}
            onClick={() => onConnect('user')}
            type="button"
          >
            Connect for you
          </button>
        </div>
      </Section>
      <Section
        description={
          'A separate connection for one project or channel. Agents working there can use it once '
          + 'someone gives them access on Agents with access.'
        }
        title="For a project or channel"
      >
        <div>
          <button
            className="admin-button admin-button-secondary"
            data-testid="app-connect-for-a-place"
            disabled={!canConnect}
            onClick={() => onConnect('project')}
            type="button"
          >
            Connect for a project or channel
          </button>
        </div>
      </Section>
      {app.setupSurface ? (
        <Section
          description="Keep a project’s board in step with this service, as well as letting agents use it."
          title="For a project board"
        >
          <div><AppBoardSourceAction setupSurface={app.setupSurface} /></div>
        </Section>
      ) : null}
      <Section title="For the company">
        <p className="text-sm text-[color:var(--tx2)]">
          An organisation administrator connects a service once for everyone.{' '}
          {administers ? (
            <>
              What is connected for the company is under{' '}
              <Link className={linkClass} to="/admin/connections">Company connections</Link>.
            </>
          ) : (
            'Ask one if the whole company needs it.'
          )}
        </p>
      </Section>
    </div>
  )
}
