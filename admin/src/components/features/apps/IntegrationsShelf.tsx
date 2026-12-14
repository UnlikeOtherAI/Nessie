import { Link } from 'react-router-dom'
import { Icon, type IconName } from '../../primitives/icons'
import { BrandGlyph } from '../brand-marks'
import type { BrandMarkName } from '../../../lib/brand-marks'
import { CATALOGUE_CARD_CLASS, CATALOGUE_GRID_CLASS } from '../../shared/catalogue/catalogue-grid'
import { CONNECTOR_ACCOUNT_IDS, type IntegrationSlug } from '@nessie/schemas'
import { INTEGRATION_GROUPS, integrationPath } from './integrations-shelf'
import { VouchedAppsSection } from './VouchedAppsSection'
import { AppIcon } from './AppIcon'
import { appText } from '../../../i18n/apps'
import { useSlackPostingEnabled } from '../../../facades/connections/hooks'

const integrationGroupText = (group: string): string => appText(`integrations.groups.${group}`)
const integrationName = (slug: IntegrationSlug): string => appText(`integrations.items.${slug}.name`)
const integrationDescription = (slug: IntegrationSlug): string => appText(`integrations.items.${slug}.description`)

// A service with no mark of its own in the icon set (Linear) is drawn by what
// it is for.
const ICONS: Record<IntegrationSlug, { kind: 'brand'; name: BrandMarkName } | { kind: 'icon'; name: IconName }> = {
  'cloud-browser': { kind: 'icon', name: 'globe' },
  'google-analytics': { kind: 'icon', name: 'telemetry' },
  odoo: { kind: 'icon', name: 'organisation' },
  'deep-water': { kind: 'icon', name: 'search' },
  github: { kind: 'brand', name: 'github' },
  'google-workspace': { kind: 'brand', name: 'google' },
  jira: { kind: 'brand', name: 'jira' },
  linear: { kind: 'icon', name: 'checklist' },
  'local-ai': { kind: 'icon', name: 'aiModels' },
  memory: { kind: 'icon', name: 'brain' },
  'microsoft-365': { kind: 'brand', name: 'microsoft' },
  slack: { kind: 'brand', name: 'slack' },
  trello: { kind: 'brand', name: 'trello' },
}

const connectorShelfIcons: Partial<Record<IntegrationSlug, string>> = {
  odoo: `/api/v1/integrations/apps/${CONNECTOR_ACCOUNT_IDS['odoo']}/icon`,
  'google-analytics': `/api/v1/integrations/apps/${CONNECTOR_ACCOUNT_IDS['google-analytics']}/icon`,
}

type IntegrationsShelfProps = { onBrowseAll: () => void; query: string }

export const IntegrationsShelf = ({ onBrowseAll, query }: IntegrationsShelfProps) => {
  const slackPosting = useSlackPostingEnabled()
  const term = query.trim().toLocaleLowerCase()
  const items = INTEGRATION_GROUPS.flatMap(group => group.items.map(({ slug }) => ({
    slug, name: integrationName(slug), category: integrationGroupText(group.id),
    description: slug === 'slack' && !slackPosting
      ? appText('integrations.items.slack.descriptionPostingOff') : integrationDescription(slug),
  }))).filter(item => [item.name, item.slug, item.category, item.description]
    .some(text => text.toLocaleLowerCase().includes(term)))
  return (
    <>
      {items.length > 0 && (
        <ul className={CATALOGUE_GRID_CLASS}>
          {items.map(({ slug, name, category, description }) => {
            const glyph = ICONS[slug]
            const fallbackIcon = glyph.kind === 'brand'
              ? <BrandGlyph aria-hidden="true" className="h-6 w-6" name={glyph.name} />
              : <Icon aria-hidden="true" name={glyph.name} size="lg" />
            return (
              <li className="min-w-0" key={slug}>
                <Link className={CATALOGUE_CARD_CLASS} data-testid={`integration-${slug}`} to={integrationPath(slug)}>
                  <span className="flex items-center gap-3">
                    <AppIcon displayName={name} iconUrl={connectorShelfIcons[slug] ?? null} size="card"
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
