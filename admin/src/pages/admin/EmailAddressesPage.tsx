import { useOpenRoute } from '../../navigation/useOpenRoute'

import { useTranslation } from 'react-i18next'

import { AccountsList } from '../../components/features/accounts/AccountsList'
import {
  ADD_EMAIL_ADDRESS_PATH,
  emailAddressPath,
} from '../../components/features/email-addresses/email-address-paths'
import { CompanySignaturePanel } from '../../components/features/email-signatures/CompanySignaturePanel'
import { Icon } from '../../components/primitives/icons'
import { TabBar } from '../../components/primitives/TabBar'
import { EmptyState } from '../../components/shared/EmptyState'
import { HelpButton, HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../components/shared/HelpRail'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useAccounts } from '../../facades/accounts/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { teamScopeValue } from '../../lib/admin-scope'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/AuthSessionProvider'

const EMAIL_TABS = ['addresses', 'signature'] as const

/**
 * Admin › Email addresses: the selected team's shared addresses, beside its
 * phone numbers. A row is the team's mailbox account from the one accounts
 * read (`GET /api/accounts?scope=team:<id>`), opened on the one account page;
 * Add email address starts the guided flow. The list is the selected team's
 * because a team's address is the team's — the server connects one only for
 * the team the person is working in.
 */
export const EmailAddressesPage = () => {
  const { t } = useTranslation('settingsConnections')
  const navigate = useOpenRoute()
  const { me } = useAuthSession()
  const canManage = useIsOrganizationAdmin()
  const teamId = me?.context.teamId ?? null
  const teams = useTeams()
  const teamName = teams.data?.find((team) => team.id === teamId)?.name
  const accounts = useAccounts(teamId ? teamScopeValue(teamId) : '', canManage && Boolean(teamId))
  const personal = useAccounts('me', canManage && Boolean(teamId))
  const addresses = [...(accounts.data?.accounts ?? []), ...(personal.data?.accounts ?? [])]
    .filter((account) => account.purpose === 'mail' && (account.kind === 'mailbox' || account.kind === 'comms'))
  const inventory = {
    isError: accounts.isError || personal.isError,
    isLoading: accounts.isLoading || personal.isLoading,
    refetch: () => Promise.all([accounts.refetch(), personal.refetch()]),
  }
  const rail = useHelpRail('email-addresses')
  const ready = canManage && Boolean(teamId)
  const [tab, selectTab] = useTabParam('tab', EMAIL_TABS, 'addresses')

  return (
    <HelpRailLayout
      onClose={() => rail.setOpen(false)}
      open={rail.open}
      rail={(
        <HelpRail id="email-addresses-help" onClose={() => rail.setOpen(false)}>
          <HelpRailSection title={t('emailAddresses.helpTitle')}>{t('emailAddresses.help')}</HelpRailSection>
        </HelpRail>
      )}
      wide={rail.wide}
    >
      <ScreenHeader
        actions={ready && tab === 'addresses' ? [{
          id: 'add-email-address',
          label: t('emailAddresses.add'),
          onSelect: () => void navigate(ADD_EMAIL_ADDRESS_PATH),
          primary: true,
          priority: 1,
        }] : []}
        leading={<Icon name="mail" />}
        subtitle={ready && teamName ? t('emailAddresses.subtitle', { team: teamName }) : undefined}
        title={t('emailAddresses.title')}
      />
      <PageBody>
        <div className="flex min-w-0 items-center justify-between gap-3">
          <TabBar
            ariaLabel={t('emailAddresses.title')}
            items={[
              { label: t('emailAddresses.tabs.addresses'), value: 'addresses' },
              { label: t('emailAddresses.tabs.signature'), value: 'signature' },
            ]}
            onChange={selectTab}
            value={tab}
          />
          <HelpButton onClick={() => rail.setOpen(!rail.open)} />
        </div>
        {!canManage ? <p>{t('emailAddresses.adminRequired')}</p>
          : !teamId ? <p>{t('emailAddresses.chooseTeam')}</p>
          : tab === 'signature' ? <CompanySignaturePanel />
          : (
            <QueryState
              errorLabel={t('emailAddresses.loadError')}
              loadingLabel={t('emailAddresses.loading')}
              query={inventory}
            >
              {() => (
                <AccountsList
                  accounts={addresses}
                  empty={<EmptyState>{t('emailAddresses.empty')}</EmptyState>}
                  label={t('emailAddresses.title')}
                  pathFor={emailAddressPath}
                />
              )}
            </QueryState>
          )}
      </PageBody>
    </HelpRailLayout>
  )
}
