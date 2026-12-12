import type { AppDetailRecord } from '@nessie/schemas'
import { Link } from 'react-router-dom'
import { DEEP_WATER_PRODUCT_SLUG } from '../../../facades/deep-water/hooks'
import { appText } from '../../../i18n/apps'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Button } from '../../primitives/Button'
import { Pill } from '../../primitives/Pill'
import { DeepCrmTeamControls } from '../deep-crm/DeepCrmTeamControls'
import { DeepWaterTeamControls } from '../deep-water/DeepWaterTeamControls'
import { AppIcon } from './AppIcon'
import { AppTrustBadge } from './AppTrustBadge'
import { CatalogueHero } from './CatalogueChrome'
import { appCardStatus, appUnavailableExplanation } from './app-card-presentation'
import { appDetailCta, appHeroMeta, appIsManagedDeepCrm, appProviderLine } from './app-detail-view'
import { appTrustOrigin, appTrustState } from './app-trust'

type AppDetailHeroProps = {
  app: AppDetailRecord
  onConnect: () => void
}

export const AppDetailHero = ({ app, onConnect }: AppDetailHeroProps) => {
  const openRoute = useOpenRoute()
  const cta = appDetailCta(app)
  const status = appCardStatus(app)
  const meta = appHeroMeta(app)
  const trust = appTrustState(app)
  const explanation = app.availableForNewConnections === false && app.appSource === 'nessie_catalog'
    ? { text: appText('catalog.unavailableForNewConnections'), link: null }
    : appUnavailableExplanation(app)
  const deepWater = app.slug === DEEP_WATER_PRODUCT_SLUG
  const deepCrm = appIsManagedDeepCrm(app)
  const teamManaged = deepWater || deepCrm
  const blocked = teamManaged
    ? null
    : cta.kind === 'disabled'
      ? { label: null, reason: explanation ?? { link: null, text: cta.title } }
      : cta.kind === 'none' && status.kind === 'quiet'
        ? { label: status.label, reason: explanation }
        : null

  return (
    <CatalogueHero
      badges={(
        <>
          <AppTrustBadge describe={trust !== 'notReviewed'} origin={appTrustOrigin(app)} state={trust} />
          {status.kind === 'indicator' ? <Pill tone={status.tone}>{status.label}</Pill> : null}
        </>
      )}
      description={
        app.slug === 'odoo' || app.slug === 'google-analytics'
          ? appText(`integrations.items.${app.slug}.description`)
          : app.longDescription ?? app.shortDescription
      }
      leading={<AppIcon displayName={app.displayName} iconUrl={app.iconUrl} size="hero" />}
      subtitle={(
        <>
          <p className="text-sm text-[color:var(--tx2)]">{appProviderLine(app)}</p>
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
        </>
      )}
      testId="app-detail-hero"
      title={app.displayName}
    >
      {deepWater ? <div className="mt-3"><DeepWaterTeamControls /></div> : null}
      {deepCrm ? <div className="mt-3"><DeepCrmTeamControls /></div> : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {teamManaged ? null : cta.kind === 'connect' ? (
          <Button data-testid="app-detail-cta" onClick={onConnect} variant={cta.tone}>
            {cta.label}
          </Button>
        ) : cta.kind === 'open' ? (
          <Button data-testid="app-detail-cta" onClick={() => { void openRoute(cta.href) }} variant={cta.tone}>
            {cta.label}
          </Button>
        ) : cta.kind === 'link' ? (
          <Link className={`admin-button admin-button-${cta.tone}`} data-testid="app-detail-cta" to={cta.href}>
            {cta.label}
          </Link>
        ) : cta.kind === 'disabled' ? (
          <Button data-testid="app-detail-cta" disabled title={cta.title} variant={cta.tone}>
            {cta.label}
          </Button>
        ) : null}
        {blocked ? (
          <div className="flex flex-col gap-0.5" data-testid="app-detail-blocked">
            {blocked.label ? <span className="text-sm font-medium text-[color:var(--tx2)]">{blocked.label}</span> : null}
            {blocked.reason ? (
              <span className="text-xs text-[color:var(--tx3)]">
                {blocked.reason.text}
                {blocked.reason.link ? (
                  <>
                    {' '}
                    <Link className="underline" data-testid="app-detail-blocked-link" to={blocked.reason.link.href}>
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
    </CatalogueHero>
  )
}
