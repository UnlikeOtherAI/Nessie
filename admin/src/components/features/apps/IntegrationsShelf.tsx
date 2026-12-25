import { Link } from 'react-router-dom'
import { Icon } from '../../primitives/icons'
import { BrandGlyph } from '../brand-marks'
import { CATALOGUE_CARD_CLASS, CATALOGUE_GRID_CLASS } from '../../shared/catalogue/catalogue-grid'
import { integrationPath } from './integrations-shelf'
import { CONNECTOR_ICONS, INTEGRATION_GLYPHS } from './integration-glyphs'
import { VouchedAppsSection } from './VouchedAppsSection'
import { AppIcon } from './AppIcon'
import { appText } from '../../../i18n/apps'
import { useIntegrationCards } from './useIntegrationCards'

type IntegrationsShelfProps = { onBrowseAll: () => void; query: string }

export const IntegrationsShelf = ({ onBrowseAll, query }: IntegrationsShelfProps) => {
  const items = useIntegrationCards(query)
  return (
    <>
      {items.length > 0 && (
        <ul className={CATALOGUE_GRID_CLASS}>
          {items.map(({ slug, name, category, description }) => {
            const glyph = INTEGRATION_GLYPHS[slug]
            const fallbackIcon = glyph.kind === 'brand'
              ? <BrandGlyph className="h-6 w-6" name={glyph.name} />
              : <Icon aria-hidden="true" name={glyph.name} size="lg" />
            return (
              <li className="min-w-0" key={slug}>
                <Link className={CATALOGUE_CARD_CLASS} data-testid={`integration-${slug}`} to={integrationPath(slug)}>
                  <span className="flex items-center gap-3">
                    <AppIcon displayName={name} iconUrl={CONNECTOR_ICONS[slug] ?? null} size="card"
                      fallbackIcon={fallbackIcon} />
                    <span className="grid min-w-0 flex-1 gap-1">
                      <span className="flex items-center gap-1.5 text-[0.9375rem] font-semibold leading-5">
                        <span className="min-w-0 break-words">{name}</span>
                        <span className="flex shrink-0 text-[color:var(--success-text)]" title={appText('integrations.verified')}>
                          <Icon aria-label={appText('integrations.verified')} name="shieldCheck" size="sm" />
                        </span>
                      </span>
                      <span className="text-xs leading-4 text-[color:var(--tx3)]">{category}</span>
                    </span>
                    <Icon aria-hidden="true" name="chevronRight" size="sm" />
                  </span>
                  <span className="text-sm leading-5 text-[color:var(--tx2)]">{description}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <VouchedAppsSection hasIntegrations={items.length > 0} query={query} />
      <p className="text-sm text-[color:var(--tx2)]">
        {appText('integrations.footerLead')}{' '}
        <button className="text-[color:var(--lnk)] hover:underline" onClick={onBrowseAll} type="button">
          {appText('catalogue.browseAll')}
        </button>{' '}
        {appText('integrations.footerTail')}
      </p>
    </>
  )
}
