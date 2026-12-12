import type { AppDetailRecord } from '@nessie/schemas'
import { appText } from '../../../i18n/apps'
import { Link } from 'react-router-dom'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { DEEP_WATER_PRODUCT_SLUG } from '../../../facades/deep-water/hooks'
import { Pill } from '../../primitives/Pill'
import { DeepCrmTeamControls } from '../deep-crm/DeepCrmTeamControls'
import { DeepWaterTeamControls } from '../deep-water/DeepWaterTeamControls'
import { AppIcon } from './AppIcon'
import { AppTrustBadge } from './AppTrustBadge'
import { appTrustOrigin, appTrustState } from './app-trust'
import { appCardStatus, appUnavailableExplanation } from './app-card-presentation'
import {
  appDetailCta,
  appHeroMeta,
  appIsManagedDeepCrm,
  appProviderLine,
} from './app-detail-view'

type AppDetailHeroProps = {
  app: AppDetailRecord
  onConnect: () => void
}

// The hero answers "what is this and what happens if I connect it?" — the app's
// mark, who publishes it, how far Nessie vouches for it, what it can do, and
// one control. Endpoints, transports and sign-in mechanics are not facts a
// person needs to decide that, so none of them render here. It stands above
// the tabs, so its one control — and DeepWater's team switch — is on every
// tab; everything with a choice to make lives on Connect and Accounts.
export const AppDetailHero = ({ app, onConnect }: AppDetailHeroProps) => {
  const openRoute = useOpenRoute()
  const cta = appDetailCta(app)
  const status = appCardStatus(app)
  const meta = appHeroMeta(app)
  const trust = appTrustState(app)
  // Why this person cannot start the app themselves, said out loud.
  //
  // Two shapes reach here. `none` is the state with no control at all
  // (unavailable / turned off by an admin); `disabled` is a button that is
  // visible but cannot be pressed — an integration-managed app, which is
  // switched on for the team by its product rather than connected here.
  //
  // The disabled case carries its reason in the button's `title`, which is
  // enough on a card but not here: a tooltip is invisible on touch and to
  // anyone who does not think to hover, and the detail view is the surface
  // whose whole job is to explain. A greyed button with no sentence beside it
  // is the exact dead end this page exists to prevent.
  //
  // The explanation is the same one the card's tooltip carries, plus the door
  // when a page owns the decision. `connecting` is the one disabled state with
  // no explanation of its own — it is not an availability verdict — so the
  // action's `title` stands in there.
  const explanation = app.availableForNewConnections === false && app.appSource === 'nessie_catalog'
    ? { text: appText('catalog.unavailableForNewConnections'), link: null }
    : appUnavailableExplanation(app)
  // DeepWater is switched on for a team here, by its owner, rather than
  // connected: its own controls take the place of Connect and of the sentence
  // explaining why Connect cannot be pressed.
  const deepWater = app.slug === DEEP_WATER_PRODUCT_SLUG
  // DeepCRM is turned on by a team's CRM choice, never connected: its hero
  // says where it stands for this team and offers the repair, not Connect.
  const deepCrm = appIsManagedDeepCrm(app)
  const teamManaged = deepWater || deepCrm
  const blocked = teamManaged
    ? null
    :
    cta.kind === 'disabled'
      ? { label: null, reason: explanation ?? { link: null, text: cta.title } }
      : cta.kind === 'none' && status.kind === 'quiet'
        ? { label: status.label, reason: explanation }
        : null

  return (
    <section
      className={[
        'rounded-[var(--radius-xl)] border border-[color:var(--line)]',
        'bg-[color:var(--panel)] p-6 sm:p-8',
      ].join(' ')}
      data-testid="app-detail-hero"
    >
      <div className="flex min-w-0 gap-4 sm:gap-5">
        <AppIcon displayName={app.displayName} iconUrl={app.iconUrl} size="hero" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {/* h2: the screen's one h1 is the ScreenHeader's title, which the
                settle focuses (docs/navigation/overview.md §9/§12). */}
            <h2 className="min-w-0 text-2xl font-semibold text-[color:var(--tx)]">
              {app.displayName}
            </h2>
            <AppTrustBadge describe={trust !== 'notReviewed'} origin={appTrustOrigin(app)} state={trust} />
            {/* The hero is the surface with room for words: the card carries
                the same state as a dot and hands this label to its tooltip. */}
            {status.kind === 'indicator' ? (
              <Pill tone={status.tone}>{status.label}</Pill>
            ) : null}
          </div>
          <p className="text-sm text-[color:var(--tx2)]">{appProviderLine(app)}</p>
          {/* The chip's word, completed where the decision to connect is made:
              when Nessie tested it and the review itself, or why to be careful. */}
          {trust === 'reviewed' && app.nessieApproval ? (
            <div className="text-xs text-[color:var(--tx3)]" data-testid="catalog-review">
              <p>
                {appText('catalog.reviewDates', {
                  tested: new Date(app.nessieApproval.testedAt).toLocaleDateString(),
                  expires: new Date(app.nessieApproval.expiresAt).toLocaleDateString(),
                })}
                {' · '}
                <a className="underline" href={app.nessieApproval.evidenceUrl} rel="noreferrer" target="_blank">
                  {appText('catalog.reviewEvidence')}
                </a>
              </p>
              {app.nessieApproval.limitations.map((limit) => <p key={limit}>{limit}</p>)}
            </div>
          ) : trust === 'notReviewed' ? (
            <p className="text-xs text-[color:var(--tx3)]" data-testid="app-trust-help">
              {appText('trust.notReviewedHelp')}
            </p>
          ) : null}

          <p
            className={[
              'mt-2 max-w-2xl border-t border-[color:var(--sep)] pt-4',
              'text-sm leading-6 text-[color:var(--tx2)]',
            ].join(' ')}
          >
            {app.slug === 'odoo' || app.slug === 'google-analytics'
              ? appText(`integrations.items.${app.slug}.description`)
              : app.longDescription ?? app.shortDescription}
          </p>

          {deepWater ? (
            <div className="mt-3">
              <DeepWaterTeamControls />
            </div>
          ) : null}
          {deepCrm ? (
            <div className="mt-3">
              <DeepCrmTeamControls />
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {teamManaged ? null : cta.kind === 'connect' ? (
              // The one control on this page that acts rather than navigates.
              // It opens the shared review dialog; only its explicit confirm
              // button may begin a connection.
              <button
                className={`admin-button admin-button-${cta.tone}`}
                data-testid="app-detail-cta"
                onClick={onConnect}
                type="button"
              >
                {cta.label}
              </button>
            ) : cta.kind === 'open' ? (
              // A built-in app: its connector's Integrations page connects it.
              <button
                className={`admin-button admin-button-${cta.tone}`}
                data-testid="app-detail-cta"
                onClick={() => { void openRoute(cta.href) }}
                type="button"
              >
                {cta.label}
              </button>
            ) : cta.kind === 'link' ? (
              <Link
                className={`admin-button admin-button-${cta.tone}`}
                data-testid="app-detail-cta"
                to={cta.href}
              >
                {cta.label}
              </Link>
            ) : cta.kind === 'disabled' ? (
              // Disabled styling belongs to `.admin-button:disabled` in
              // styles.css — an unlayered `.admin-button:hover` outranks any
              // `disabled:*` utility written here.
              <button
                className={`admin-button admin-button-${cta.tone}`}
                data-testid="app-detail-cta"
                disabled
                title={cta.title}
                type="button"
              >
                {cta.label}
              </button>
            ) : null}
            {blocked ? (
              <div className="flex flex-col gap-0.5" data-testid="app-detail-blocked">
                {blocked.label ? (
                  <span className="text-sm font-medium text-[color:var(--tx2)]">
                    {blocked.label}
                  </span>
                ) : null}
                {blocked.reason ? (
                  <span className="text-xs text-[color:var(--tx3)]">
                    {blocked.reason.text}
                    {/* Naming the door is not opening it: a member told the app
                        lives in Integrations still has to go and find it. */}
                    {blocked.reason.link ? (
                      <>
                        {' '}
                        <Link
                          className="underline"
                          data-testid="app-detail-blocked-link"
                          to={blocked.reason.link.href}
                        >
                          {blocked.reason.link.label}
                        </Link>
                      </>
                    ) : null}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {meta ? <p className="mt-2 text-xs text-[color:var(--tx3)]">{meta}</p> : null}
        </div>
      </div>
    </section>
  )
}
