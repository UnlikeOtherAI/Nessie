import type { AccountRecord } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AccountsList } from '../../components/features/accounts/AccountsList'
import { LockedAppsList } from '../../components/features/apps/LockedAppsList'
import { CloudBrowserPanel, type CloudBrowserLevel } from '../../components/features/browser-cloud/CloudBrowserPanel'
import { MailboxConnectionForm } from '../../components/features/mailbox-connections/MailboxConnectionForm'
import { AdministratorContact } from '../../components/shared/AdministratorContact'
import { EmptyState } from '../../components/shared/EmptyState'
import { Section } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { ORGANISATION_ACCOUNTS, teamAccountsScope, useAccounts } from '../../facades/accounts/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useSessionTeam } from '../../facades/projects/hooks'
import { useAdministratorContacts } from '../../facades/users/administrator-contacts'
import { useAuthSession } from '../../providers/AuthSessionProvider'

const hasBrowser = (accounts: readonly AccountRecord[]): boolean =>
  accounts.some((account) => account.kind === 'browser')

/**
 * Company connections: what the company has signed in to on its agents'
 * behalf — the working team's shared mailboxes and cloud browser account, and
 * the whole organisation's, in the one list (`GET /api/v1/identity/accounts`, read once
 * for each owner). Each row says whose it is and opens that account's page
 * (`/admin/connections/:accountId`). Beneath it: a way to connect another
 * shared mailbox for the team, the cloud browser's home page for whichever of
 * the two has no account yet, and the apps the organisation has locked.
 *
 * There is no choice of whose connections to show. Another team's are that
 * team's: an owner or admin switches team to reach them. Named apart from
 * Apps on purpose: an app is a capability from the catalogue, and this is
 * what the company has connected. Where each team's calls are hosted is that
 * team's own setting, on its page under Teams.
 */
export const CompanyConnectionsPage = () => {
  const { t: operationsT } = useTranslation('operations')
  const { t } = useTranslation('settingsConnections')
  const { me } = useAuthSession()
  const canManage = useIsOrganizationAdmin()
  const team = useSessionTeam()
  const teamId = me?.context.teamId ?? null
  const contacts = useAdministratorContacts(!canManage)
  // Both reads are the owner's or admin's; nobody else is refused on arrival.
  const company = useAccounts(ORGANISATION_ACCOUNTS, canManage)
  const shared = useAccounts(teamId ? teamAccountsScope(teamId) : '', canManage && Boolean(teamId))
  const [notice, setNotice] = useState<string | null>(null)
  const title = operationsT('adminPages.companyConnections')

  if (!canManage) {
    return (
      <SettingsPanel eyebrow={operationsT('adminPages.organisation')} title={title}>
        <AdministratorContact names={contacts} what={t('accountPage.companyConnectionsOnlyAdmins')} />
      </SettingsPanel>
    )
  }

  // The team's own first: it is the team the person is working in.
  const teamAccounts = shared.data?.accounts ?? []
  const companyAccounts = company.data?.accounts ?? []
  const listed = {
    isError: company.isError || shared.isError,
    isLoading: company.isLoading || (Boolean(teamId) && shared.isLoading),
    refetch: () => Promise.all([company.refetch(), ...(teamId ? [shared.refetch()] : [])]),
  }
  // The home page is set here only until an account holds it: then it is on that account's page.
  const browserLevels: CloudBrowserLevel[] = [
    ...(company.isSuccess && !hasBrowser(companyAccounts)
      ? [{ label: t('accountPage.homepageOrganisation'), scope: 'organization' as const }] : []),
    ...(team && shared.isSuccess && !hasBrowser(teamAccounts)
      ? [{ label: t('accountPage.homepageTeam', { team: team.name }), scope: 'team' as const, teamId: team.id }] : []),
  ]

  return (
    <SettingsPanel
      eyebrow={operationsT('adminPages.organisation')}
      subtitle={team ? t('accountPage.companySubtitle', { team: team.name }) : undefined}
      title={title}
    >
      <div className="grid gap-8">
        {notice ? <p aria-live="polite" className="text-sm text-[color:var(--tx2)]">{notice}</p> : null}
        <Section title={t('accountPage.accountsTitle')}>
          <QueryState
            errorLabel={t('accountPage.accountsLoadError')}
            loadingLabel={t('accountPage.accountsLoading')}
            query={listed}
          >
            {() => (
              <AccountsList
                accounts={[...teamAccounts, ...companyAccounts]}
                empty={<EmptyState>{t('accountPage.companyEmpty')}</EmptyState>}
                label={t('accountPage.companyAccounts')}
              />
            )}
          </QueryState>
        </Section>
        {team ? (
          <Section
            description={t('accountPage.sharedMailboxDescription')}
            title={t('accountPage.sharedMailboxesFor', { team: team.name })}
          >
            <div>
              <MailboxConnectionForm
                onConnected={() => setNotice(t('accountPage.mailboxConnectedNotice'))}
                scope="team"
                teamId={team.id}
              />
            </div>
          </Section>
        ) : null}
        {browserLevels.length > 0 ? <CloudBrowserPanel levels={browserLevels} /> : null}
        <LockedAppsList />
      </div>
    </SettingsPanel>
  )
}
