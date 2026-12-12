import type { AccountRecord } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AccountsList } from '../../components/features/accounts/AccountsList'
import { LockedAppsList } from '../../components/features/apps/LockedAppsList'
import { CloudBrowserPanel } from '../../components/features/browser-cloud/CloudBrowserPanel'
import { MailboxConnectionForm } from '../../components/features/mailbox-connections/MailboxConnectionForm'
import { AdminScopeNotice } from '../../components/features/settings/AdminScopeNotice'
import { useAdminScope } from '../../components/features/settings/useAdminScope'
import { EmptyState } from '../../components/shared/EmptyState'
import { Section } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useAccounts } from '../../facades/accounts/hooks'
import { useIsOrganizationAdmin, useIsOwner } from '../../facades/auth/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { connectionScopeOptions } from './scope-entitlements'

type Listed = { accounts: AccountRecord[]; query: ReturnType<typeof useAccounts> }

const AccountsSection = ({ empty, listed, label }: { empty: string; label: string; listed: Listed }) => {
  const { t } = useTranslation('settingsConnections')
  return (
  <Section title={t('accountPage.accountsTitle')}>
    <QueryState errorLabel={t('accountPage.accountsLoadError')} loadingLabel={t('accountPage.accountsLoading')} query={listed.query}>
      {() => (
        <AccountsList accounts={listed.accounts} empty={<EmptyState>{empty}</EmptyState>} label={label} />
      )}
    </QueryState>
  </Section>
  )
}

/**
 * A team's side: its shared mailboxes and its cloud browser account as rows of
 * the one list, a way to connect another shared mailbox for it alone, and —
 * until the team has one — the form that connects its cloud browser account.
 */
const TeamConnections = ({ listed, teamId }: { listed: Listed; teamId: string }) => {
  const { t } = useTranslation('settingsConnections')
  const [notice, setNotice] = useState<string | null>(null)
  const hasBrowser = listed.accounts.some((account) => account.kind === 'browser')
  return (
    <div className="grid gap-8">
      {notice ? <p aria-live="polite" className="text-sm text-[color:var(--tx2)]">{notice}</p> : null}
      <AccountsSection empty={t('accountPage.teamEmpty')} label={t('accountPage.companyAccounts')} listed={listed} />
      <Section
        description={t('accountPage.sharedMailboxDescription')}
        title={t('accountPage.sharedMailboxes')}
      >
        <div>
          <MailboxConnectionForm
            onConnected={() => setNotice(t('accountPage.mailboxConnectedNotice'))}
            scope="team"
            teamId={teamId}
          />
        </div>
      </Section>
      {listed.query.isSuccess && !hasBrowser ? <CloudBrowserPanel scope="team" teamId={teamId} /> : null}
    </div>
  )
}

/**
 * The organisation's own side: the company cloud browser account as a row of
 * the one list — its form until one is connected — and the apps it has locked.
 * The account is the owner's to connect, which the panel shows an admin
 * greyed and saying so; its lock and home page are theirs to set.
 */
const OrganisationConnections = ({ listed }: { listed: Listed }) => {
  const { t } = useTranslation('settingsConnections')
  const hasBrowser = listed.accounts.some((account) => account.kind === 'browser')
  return (
    <div className="grid gap-8">
      <AccountsSection empty={t('accountPage.companyEmpty')} label={t('accountPage.companyAccounts')} listed={listed} />
      {listed.query.isSuccess && !hasBrowser ? <CloudBrowserPanel scope="organization" /> : null}
      <LockedAppsList />
    </div>
  )
}

/**
 * Company connections: what the company has signed in to on its agents'
 * behalf, at the organisation and at each team — one page with a scope switch,
 * listing from the one accounts read (`GET /api/v1/identity/accounts?scope=…`). Each row
 * opens that account's page (`/admin/connections/:accountId`). Named apart
 * from Apps on purpose: an app is a capability from the catalogue, and this is
 * what the company has connected. Where each team's calls are hosted is that
 * team's own setting, on its page under Teams.
 */
export const CompanyConnectionsPage = () => {
  const { t: operationsT } = useTranslation('operations')
  const { t } = useTranslation('settingsConnections')
  const { me } = useAuthSession()
  const isOwner = useIsOwner()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const teams = useTeams()
  const options = useMemo(
    () => (teams.data ? connectionScopeOptions({ isOrganizationAdmin, isOwner }, teams.data) : null),
    [isOrganizationAdmin, isOwner, teams.data],
  )
  const { resolution, strip } = useAdminScope({
    ariaLabel: operationsT('adminPages.whoseConnections'),
    failed: teams.isError,
    options,
    preferredTeamId: me?.context.teamId ?? null,
  })
  const ready = resolution.status === 'ready'
  // The address's own scope, never the session's: `organisation` or `team:<id>`.
  const query = useAccounts(ready ? resolution.option.value : 'organisation', ready)
  const host: SettingsTabHostProps = {
    eyebrow: operationsT('adminPages.organisation'),
    tabs: strip,
    title: operationsT('adminPages.companyConnections'),
  }

  if (resolution.status !== 'ready') {
    return (
      <AdminScopeNotice
        host={host}
        refusal={t('accountPage.companyConnectionsOnlyAdmins')}
        resolution={resolution}
        title={operationsT('adminPages.companyConnections')}
      />
    )
  }

  const { option, scope } = resolution
  const listed: Listed = { accounts: query.data?.accounts ?? [], query }
  return (
    <SettingsPanel
      eyebrow={operationsT('adminPages.organisation')}
      host={host}
      key={option.value}
      title={operationsT('adminPages.companyConnections')}
    >
      {scope.kind === 'team'
        ? <TeamConnections listed={listed} teamId={scope.teamId} />
        : <OrganisationConnections listed={listed} />}
    </SettingsPanel>
  )
}
