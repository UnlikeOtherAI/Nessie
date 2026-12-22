import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Link, useLocation, useParams } from 'react-router-dom'

import { AccountsList } from '../../../components/features/accounts/AccountsList'
import { EmptyState } from '../../../components/shared/EmptyState'
import { Section } from '../../../components/shared/PageBody'
import { SettingsPanel } from '../../../components/shared/SettingsPanel'
import { SettingsGroup, SettingsLinkRow, SettingsRow } from '../../../components/shared/SettingsRows'
import { useTranslation } from 'react-i18next'
import { IntegrationConnect } from './IntegrationConnect'
import type { Integration, IntegrationWay } from '../../../components/features/apps/integrations'
import { HAS_ACCOUNTS, useIntegration } from '../../../components/features/apps/useIntegration'

/**
 * One integration's page (`/admin/apps/integrations/:slug`, plan §6.3): what
 * it is, every way it can be connected — for you, for a project or channel,
 * for the company — the service's own way to connect it here, and the
 * accounts of that service the viewer can see, with their status. A community
 * app of the same service is named once, in words, and never offered beside
 * the first-party sign-in.
 */

const WAY_LABEL = { company: 'company', project: 'project', you: 'you' } as const

type Translate = (key: string, options?: Record<string, string>) => string

// A way done on another page is the door to that page: the whole row is the
// link. A way done here, or not offered at all, is a statement with nothing to
// press — the page's own connect control sits above this list.
const WayRow = ({ label, way, t }: { label: string; way: IntegrationWay; t: Translate }) => {
  const sentence = t(`integrations.${way.sentence}`, { service: label })
  return way.href
    ? <SettingsLinkRow description={sentence} title={label} to={way.href} />
    : <SettingsRow description={sentence} title={label}>{null}</SettingsRow>
}

const Ways = ({ integration, integrationName, t }: {
  integration: Integration
  integrationName: string
  t: Translate
}) => (
  <div data-testid="integration-ways">
    <SettingsGroup title={t('integrations.waysTitle')}>
      <WayRow
        label={t(`integrations.for.${WAY_LABEL.you}`)}
        way={integration.ways.you}
        t={(key) => t(key, { service: integrationName })}
      />
      <WayRow
        label={t(`integrations.for.${WAY_LABEL.project}`)}
        way={integration.ways.project}
        t={(key) => t(key, { service: integrationName })}
      />
      <WayRow
        label={t(`integrations.for.${WAY_LABEL.company}`)}
        way={integration.ways.company}
        t={(key) => t(key, { service: integrationName })}
      />
    </SettingsGroup>
  </div>
)

export const IntegrationPage = () => {
  const navigate = useOpenRoute()
  const { t } = useTranslation('settingsConnections')
  const { slug } = useParams<{ slug?: string }>()
  const { state } = useLocation()
  const model = useIntegration(slug)
  const back = () => void navigate('/admin/apps')

  if (!model) {
    return (
      <SettingsPanel backLabel={t('integrations.back')} eyebrow={t('integrations.eyebrow')} onBack={back} title={t('integrations.integration')}>
        <EmptyState title={t('integrations.notFound')}>
          {t('integrations.renamed')} <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/apps">{t('integrations.browseApps')}</Link>
        </EmptyState>
      </SettingsPanel>
    )
  }

  const { integration, accounts, mine, integrationName, about, communityNote } = model
  return (
    <SettingsPanel
      backLabel={t('integrations.back')}
      eyebrow={`${t('integrations.eyebrow')} · ${t(`integrations.purpose.${integration.purpose}`)}`}
      onBack={back}
      subtitle={<p className="max-w-3xl text-sm text-[color:var(--tx3)]">{t(`integrations.${about}`, { service: integrationName })}</p>}
      title={integrationName}
    >
      <div className="grid gap-8" data-testid={`integration-${integration.slug}`}>
        {/* Its own width, never the column's: a connect button is not a banner. */}
        <div className="grid justify-items-start gap-3"><IntegrationConnect accounts={accounts} slug={integration.slug} /></div>
        {HAS_ACCOUNTS(integration) ? (
          <Section title={t('integrations.accounts')}>
            <AccountsList
              accounts={accounts}
              empty={<EmptyState>{t('integrations.noAccounts', { service: integrationName })}</EmptyState>}
              label={t('integrations.accountsLabel', { service: integrationName })}
              loading={mine.isLoading}
              routeState={state}
            />
          </Section>
        ) : null}
        {/* Who it can be connected for comes last: it explains the choices,
            where the control and the accounts above are what a person acts on. */}
        <Ways integration={integration} integrationName={integrationName} t={t} />
        {communityNote ? (
          <p className="text-xs text-[color:var(--tx3)]">{communityNote}</p>
        ) : null}
      </div>
    </SettingsPanel>
  )
}
