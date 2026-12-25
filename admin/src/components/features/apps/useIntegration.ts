import { useAccounts } from '../../../facades/accounts/hooks'
import { useSlackPostingEnabled } from '../../../facades/connections/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useTranslation } from 'react-i18next'
import { integrationFor, type Integration } from './integrations'

/** Research, local models and memory are switched on, not signed in to: none has accounts to list. */
export const HAS_ACCOUNTS = (integration: Integration): boolean =>
  integration.slug !== 'deep-water' && integration.slug !== 'local-ai' && integration.slug !== 'memory'

export function useIntegration(slug?: string) {
  const { t } = useTranslation('settingsConnections')
  const integration = integrationFor(slug)
  const isManager = useIsOrganizationAdmin()
  const mine = useAccounts('me', integration !== null && HAS_ACCOUNTS(integration))
  // The company's own cloud browser account is an owner's or admin's to see.
  const company = useAccounts('organisation', isManager && integration?.slug === 'cloud-browser')
  const enabled = { slackPosting: useSlackPostingEnabled() }
  if (!integration) return null
  const shared = isManager && integration.slug === 'cloud-browser' ? company.data?.accounts ?? [] : []
  const accounts = [...(mine.data?.accounts ?? []), ...shared]
    .filter((account) => account.integration === integration.slug)
  const isTicketProvider = ['jira', 'linear', 'github', 'trello'].includes(integration.slug)
  const integrationName = isTicketProvider ? integration.name : t(`integrations.services.${integration.slug}.name`)
  const gated = integration.aboutUntilEnabled
  const about = gated && !enabled[gated.setting] ? gated.about : integration.about
  const communityNote = integration.communityNote
    ? t(`integrations.${integration.communityNote}`, { service: integrationName })
    : null

  return { integration, accounts, mine, company, integrationName, about, communityNote, isManager }
}
