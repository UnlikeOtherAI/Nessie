import type { AppDetailRecord } from '@nessie/schemas'
import { Link } from 'react-router-dom'
import { DEEP_WATER_PRODUCT_SLUG } from '../../../facades/deep-water/hooks'
import { Pill } from '../../primitives/Pill'
import { DeepWaterTeamControls } from '../deep-water/DeepWaterTeamControls'
import { AppBoardSourceAction } from './AppBoardSourceAction'
import { AppIcon } from './AppIcon'
import { appText } from './app-i18n'
import { AppTrustBadge } from './AppTrustBadge'
import { appCardStatus, appUnavailableExplanation } from './app-card-presentation'
import {
  appCanBeRemoved,
  appDetailCta,
  appHeroMeta,
  appProviderLine,
} from './app-detail-view'

type AppDetailHeroProps = {
  app: AppDetailRecord
  onConnect: () => void
  onRemove: () => void
  removing: boolean
}

// The hero answers "what is this and what happens if I connect it?" — the app's
// mark, who publishes it, how far Nessie vouches for it, what it can do, and
// one control. Endpoints, transports and sign-in mechanics are not facts a
// person needs to decide that, so none of them render here.
export const AppDetailHero = ({
  app,
  onConnect,
  onRemove,
  removing,
}: AppDetailHeroProps) => {
  const cta = appDetailCta(app)
  const status = appCardStatus(app)
  const meta = appHeroMeta(app)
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
  const explanation = appUnavailableExplanation(app)
  // DeepWater is switched on for a team here, by its owner, rather than
  // connected: its own controls take the place of Connect and of the sentence
  // explaining why Connect cannot be pressed.
  const deepWater = app.slug === DEEP_WATER_PRODUCT_SLUG
  const blocked = deepWater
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
            <AppTrustBadge trustLevel={app.trustLevel} />
            {/* The hero is the surface with room for words: the card carries
                the same state as a dot and hands this label to its tooltip. */}
            {status.kind === 'indicator' ? (
              <Pill tone={status.tone}>{status.label}</Pill>
            ) : null}
          </div>
          <p className="text-sm text-[color:var(--tx2)]">{appProviderLine(app)}</p>

          <p
            className={[
              'mt-2 max-w-2xl border-t border-[color:var(--sep)] pt-4',
              'text-sm leading-6 text-[color:var(--tx2)]',
            ].join(' ')}
          >
            {app.longDescription ?? app.shortDescription}
          </p>

          {deepWater ? (
            <div className="mt-3">
              <DeepWaterTeamControls />
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {deepWater ? null : cta.kind === 'connect' ? (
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
            <AppBoardSourceAction setupSurface={app.setupSurface} />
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
            {appCanBeRemoved(app) ? (
              <button
                className="admin-button admin-button-secondary admin-button-danger"
                data-testid="app-detail-remove"
                disabled={removing}
                onClick={onRemove}
                type="button"
              >
                {removing ? appText('detail.removing') : appText('detail.remove')}
              </button>
            ) : null}
          </div>

          {meta ? <p className="mt-2 text-xs text-[color:var(--tx3)]">{meta}</p> : null}
        </div>
      </div>
    </section>
  )
}
