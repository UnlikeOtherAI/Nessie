import {
  faGithub,
  faGoogle,
  faJira,
  faMicrosoft,
  faSlack,
  faTrello,
} from '@fortawesome/free-brands-svg-icons'
import {
  faBrain,
  faChartLine,
  faBuilding,
  faGlobe,
  faListCheck,
  faMagnifyingGlassChart,
  faMicrochip,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Link } from 'react-router-dom'
import { Icon } from '../../primitives/icons'
import { PageBody, Section } from '../../shared/PageBody'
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
const ICONS: Record<IntegrationSlug, IconDefinition> = {
  'cloud-browser': faGlobe,
  'google-analytics': faChartLine,
  odoo: faBuilding,
  'deep-water': faMagnifyingGlassChart,
  github: faGithub,
  'google-workspace': faGoogle,
  jira: faJira,
  linear: faListCheck,
  'local-ai': faMicrochip,
  memory: faBrain,
  'microsoft-365': faMicrosoft,
  slack: faSlack,
  trello: faTrello,
}

const connectorShelfIcons: Partial<Record<IntegrationSlug, string>> = {
  odoo: `/api/v1/integrations/apps/${CONNECTOR_ACCOUNT_IDS['odoo']}/icon`,
  'google-analytics': `/api/v1/integrations/apps/${CONNECTOR_ACCOUNT_IDS['google-analytics']}/icon`,
}

const cardClass = [
  'flex min-w-0 items-start gap-3 rounded-[var(--radius-lg)] border border-[color:var(--sep)]',
  'bg-[color:var(--panel)] p-4 transition-colors duration-[var(--duration-fast)]',
  'hover:border-[color:var(--border-strong)] hover:bg-[color:var(--overlay-weak)]',
].join(' ')

type IntegrationsShelfProps = {
  /** The way to the whole registry, for a service that is not on the shelf. */
  onBrowseAll: () => void
}

/**
 * Apps › Verified: the integrations Nessie builds and maintains itself, one
 * card per service, grouped by purpose, each carrying the verified mark. A card is a
 * doorway, not a connect button — the service's own page is where every way of
 * connecting it, for you, a project or the company, is laid out in words.
 */
export const IntegrationsShelf = ({ onBrowseAll }: IntegrationsShelfProps) => {
  // Slack's card offers posting only once the operator has enabled it.
  const slackPosting = useSlackPostingEnabled()
  const description = (slug: IntegrationSlug): string => slug === 'slack' && !slackPosting
    ? appText('integrations.items.slack.descriptionPostingOff')
    : integrationDescription(slug)
  return (
    <PageBody>
      {/* What sets this shelf apart from the Store, said before the first card. */}
      <p className="flex items-center gap-2 text-sm text-[color:var(--tx2)]" data-testid="integrations-verified-lead">
        <span className="flex shrink-0 text-[color:var(--success-text)]"><Icon aria-hidden="true" name="shieldCheck" size="md" /></span>
        {appText('integrations.verifiedLead')}
      </p>
      {INTEGRATION_GROUPS.map((group) => (
        <Section key={group.id} title={integrationGroupText(group.id)}>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid={`integrations-${group.id}`}>
            {group.items.map((item) => (
              <li key={item.slug}>
                <Link className={cardClass} data-testid={`integration-${item.slug}`} to={integrationPath(item.slug)}>
                  {connectorShelfIcons[item.slug] ? (
                    <AppIcon displayName={integrationName(item.slug)}
                      iconUrl={connectorShelfIcons[item.slug] ?? null} size={24} />
                  ) : <FontAwesomeIcon
                    aria-hidden="true"
                    className="mt-0.5 h-5 w-5 flex-shrink-0 text-[color:var(--tx2)]"
                    icon={ICONS[item.slug]}
                  />}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-[color:var(--tx)]">
                      <span className="min-w-0 truncate">{integrationName(item.slug)}</span>
                      <span className="flex shrink-0 text-[color:var(--success-text)]" title={appText('integrations.verified')}>
                        <Icon aria-label={appText('integrations.verified')} name="shieldCheck" size="sm" />
                      </span>
                    </span>
                    <span className="mt-0.5 block text-xs leading-5 text-[color:var(--tx3)]">{description(item.slug)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ))}
      <VouchedAppsSection />
      <p className="text-sm text-[color:var(--tx2)]">
        {appText('integrations.footerLead')}{' '}
        <button className="text-[color:var(--lnk)] hover:underline" onClick={onBrowseAll} type="button">
          {appText('catalogue.browseAll')}
        </button>{' '}
        {appText('integrations.footerTail')}
      </p>
    </PageBody>
  )
}
