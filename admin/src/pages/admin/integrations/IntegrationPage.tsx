import { Link, useNavigate, useParams } from 'react-router-dom'

import { AccountsList } from '../../../components/features/accounts/AccountsList'
import { EmptyState } from '../../../components/shared/EmptyState'
import { Section } from '../../../components/shared/PageBody'
import { SettingsPanel } from '../../../components/shared/SettingsPanel'
import { useAccounts } from '../../../facades/accounts/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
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

const WAY_LABEL = { company: 'For the company', project: 'For a project or channel', you: 'For you' } as const

const WayRow = ({ label, way }: { label: string; way: IntegrationWay }) => (
  <li className="grid gap-0.5 border-t border-[color:var(--sep)] py-2 first:border-t-0">
    <span className="text-sm font-medium text-[color:var(--tx)]">{label}</span>
    <span className="text-sm text-[color:var(--tx2)]">
      {way.sentence}
      {way.href ? (
        <>
          {' '}
          <Link className="text-[color:var(--lnk)] hover:underline" to={way.href}>{way.hrefLabel}</Link>
        </>
      ) : null}
    </span>
  </li>
)

const Ways = ({ integration }: { integration: Integration }) => (
  <Section title="Ways to connect">
    <ul className="grid" data-testid="integration-ways">
      <WayRow label={WAY_LABEL.you} way={integration.ways.you} />
      <WayRow label={WAY_LABEL.project} way={integration.ways.project} />
      <WayRow label={WAY_LABEL.company} way={integration.ways.company} />
    </ul>
  </Section>
)

/** Research and local models are switched on, not signed in to: neither has accounts to list. */
const HAS_ACCOUNTS = (integration: Integration): boolean =>
  integration.slug !== 'deep-water' && integration.slug !== 'local-ai'

export const IntegrationPage = () => {
  const navigate = useNavigate()
  const { slug } = useParams<{ slug?: string }>()
  const integration = integrationFor(slug)
  const isManager = useIsOrganizationAdmin()
  const mine = useAccounts('me', integration !== null && HAS_ACCOUNTS(integration))
  // The company's own cloud browser account is an owner's or admin's to see.
  const company = useAccounts('organisation', isManager && integration?.slug === 'cloud-browser')
  const back = () => void navigate('/admin/apps')

  if (!integration) {
    return (
      <SettingsPanel backLabel="Back to Apps" eyebrow="Apps" onBack={back} title="Integration">
        <EmptyState title="No such integration">
          It may have been renamed. <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/apps">Browse apps</Link>
        </EmptyState>
      </SettingsPanel>
    )
  }

  const accounts = [...(mine.data?.accounts ?? []), ...(company.data?.accounts ?? [])]
    .filter((account) => account.integration === integration.slug)

  return (
    <SettingsPanel
      backLabel="Back to Apps"
      eyebrow={`Apps · ${integration.purpose}`}
      onBack={back}
      subtitle={<p className="max-w-3xl text-sm text-[color:var(--tx3)]">{integration.about}</p>}
      title={integration.name}
    >
      <div className="grid gap-8" data-testid={`integration-${integration.slug}`}>
        <Ways integration={integration} />
        <IntegrationConnect accounts={accounts} slug={integration.slug} />
        {HAS_ACCOUNTS(integration) ? (
          <Section title="Accounts">
            <AccountsList
              accounts={accounts}
              empty={<EmptyState>No {integration.name} account is connected yet.</EmptyState>}
              label={`${integration.name} accounts`}
              loading={mine.isLoading}
            />
          </Section>
        ) : null}
        {integration.communityNote ? (
          <p className="text-xs text-[color:var(--tx3)]">{integration.communityNote}</p>
        ) : null}
      </div>
    </SettingsPanel>
  )
}
