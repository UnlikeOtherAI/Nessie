import { Link, useNavigate, useParams } from 'react-router-dom'

import { AccountsList } from '../../../components/features/accounts/AccountsList'
import { EmptyState } from '../../../components/shared/EmptyState'
import { Section } from '../../../components/shared/PageBody'
import { SettingsPanel } from '../../../components/shared/SettingsPanel'
import { useAccounts } from '../../../facades/accounts/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useTranslation } from 'react-i18next'
import { IntegrationConnect } from './IntegrationConnect'
import { integrationFor, type Integration, type IntegrationWay } from './integrations'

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

const WayRow = ({ label, way, t }: { label: string; way: IntegrationWay; t: Translate }) => (
  <li className="grid gap-0.5 border-t border-[color:var(--sep)] py-2 first:border-t-0">
    <span className="text-sm font-medium text-[color:var(--tx)]">{label}</span>
    <span className="text-sm text-[color:var(--tx2)]">
      {t(`integrations.${way.sentence}`, { service: label })}
      {way.href ? (
        <>
          {' '}
          <Link className="text-[color:var(--lnk)] hover:underline" to={way.href}>{t(`integrations.${way.hrefLabel}`)}</Link>
        </>
      ) : null}
    </span>
  </li>
)

const Ways = ({ integration, integrationName, t }: {
  integration: Integration
  integrationName: string
  t: Translate
}) => (
  <Section title={t('integrations.waysTitle')}>
    <ul className="grid" data-testid="integration-ways">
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
    </ul>
  </Section>
)

/** Research, local models and memory are switched on, not signed in to: none has accounts to list. */
const HAS_ACCOUNTS = (integration: Integration): boolean =>
  integration.slug !== 'deep-water' && integration.slug !== 'local-ai' && integration.slug !== 'memory'

export const IntegrationPage = () => {
  const navigate = useNavigate()
  const { t } = useTranslation('settingsConnections')
  const { slug } = useParams<{ slug?: string }>()
  const integration = integrationFor(slug)
  const isManager = useIsOrganizationAdmin()
  const mine = useAccounts('me', integration !== null && HAS_ACCOUNTS(integration))
  // The company's own cloud browser account is an owner's or admin's to see.
  const company = useAccounts('organisation', isManager && integration?.slug === 'cloud-browser')
  const back = () => void navigate('/admin/apps')

  if (!integration) {
    return (
      <SettingsPanel backLabel={t('integrations.back')} eyebrow={t('integrations.eyebrow')} onBack={back} title={t('integrations.integration')}>
        <EmptyState title={t('integrations.notFound')}>
          {t('integrations.renamed')} <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/apps">{t('integrations.browseApps')}</Link>
        </EmptyState>
      </SettingsPanel>
    )
  }

  const accounts = [...(mine.data?.accounts ?? []), ...(company.data?.accounts ?? [])]
    .filter((account) => account.integration === integration.slug)
  const isTicketProvider = ['jira', 'linear', 'github', 'trello'].includes(integration.slug)
  const integrationName = isTicketProvider ? integration.name : t(`integrations.services.${integration.slug}.name`)
  const communityNote = integration.communityNote
    ? t(`integrations.${integration.communityNote}`, { service: integrationName })
    : null

  return (
    <SettingsPanel
      backLabel={t('integrations.back')}
      eyebrow={`${t('integrations.eyebrow')} · ${t(`integrations.purpose.${integration.purpose}`)}`}
      onBack={back}
      subtitle={<p className="max-w-3xl text-sm text-[color:var(--tx3)]">{t(`integrations.${integration.about}`, { service: integrationName })}</p>}
      title={integrationName}
    >
      <div className="grid gap-8" data-testid={`integration-${integration.slug}`}>
        <Ways integration={integration} integrationName={integrationName} t={t} />
        <IntegrationConnect accounts={accounts} slug={integration.slug} />
        {HAS_ACCOUNTS(integration) ? (
          <Section title={t('integrations.accounts')}>
            <AccountsList
              accounts={accounts}
              empty={<EmptyState>{t('integrations.noAccounts', { service: integrationName })}</EmptyState>}
              label={t('integrations.accountsLabel', { service: integrationName })}
              loading={mine.isLoading}
            />
          </Section>
        ) : null}
        {communityNote ? (
          <p className="text-xs text-[color:var(--tx3)]">{communityNote}</p>
        ) : null}
      </div>
    </SettingsPanel>
  )
}
