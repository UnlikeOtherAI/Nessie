import { useOpenRoute } from '../../navigation/useOpenRoute'

import { Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AccountsList } from '../../components/features/accounts/AccountsList'
import {
  ADD_EMAIL_ADDRESS_PATH,
  emailAddressPath,
} from '../../components/features/email-addresses/email-address-paths'
import { Icon } from '../../components/primitives/icons'
import { Skeleton } from '../../components/primitives/Skeleton'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { TabBar } from '../../components/primitives/TabBar'
import { EmptyState } from '../../components/shared/EmptyState'
import { HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../components/shared/HelpRail'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { teamAccountsScope, useAccounts } from '../../facades/accounts/hooks'
import { useSignatureCatalog } from '../../facades/email-signature/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/AuthSessionProvider'

const ConnectMailboxDialog = lazyDoorway(() =>
  import('../../components/features/connected-mail/ConnectMailboxDialog').then((m) => m.ConnectMailboxDialog))
const CompanySignaturePanel = lazyDoorway(() =>
  import('../../components/features/email-signatures/CompanySignaturePanel').then((m) => m.CompanySignaturePanel))

const EMAIL_TABS = ['addresses', 'signature'] as const
const PERSONAL_TABS = ['addresses'] as const

/**
 * Admin › Email addresses: personal accounts for everyone and the selected
 * team's shared addresses for its administrators, using the same account page.
 */
export const EmailAddressesPage = ({ addingTeamAddress = false }: { addingTeamAddress?: boolean }) => {
  const { t } = useTranslation('settingsConnections')
  const navigate = useOpenRoute()
  const compactActions = useNavigationLayout() === 'single'
  const { me } = useAuthSession()
  const isAdmin = useIsOrganizationAdmin()
  const teamId = me?.context.teamId ?? null
  const canManageTeam = isAdmin && Boolean(teamId)
  const signatures = useSignatureCatalog()
  const showSignatures = isAdmin || signatures.data?.canManageTeam
  const teams = useTeams()
  const teamName = teams.data?.find((team) => team.id === teamId)?.name
  const shared = useAccounts(teamId ? teamAccountsScope(teamId) : '', canManageTeam)
  const personal = useAccounts('me')
  const addresses = [...(canManageTeam ? shared.data?.accounts ?? [] : []), ...(personal.data?.accounts ?? [])]
    .filter((account) => account.purpose === 'mail' && (account.kind === 'mailbox' || account.kind === 'comms'))
  const inventory = {
    isError: personal.isError || (canManageTeam && shared.isError),
    isLoading: personal.isLoading || (canManageTeam && shared.isLoading),
    refetch: () => canManageTeam ? Promise.all([personal.refetch(), shared.refetch()]) : personal.refetch(),
  }
  const rail = useHelpRail('email-addresses')
  const [tab, selectTab] = useTabParam('tab', showSignatures || signatures.isPending ? EMAIL_TABS : PERSONAL_TABS, 'addresses')
  const [connectingPersonal, setConnectingPersonal] = useState(false)
  const actions: PageHeaderAction[] = tab === 'addresses' ? [{
    compact: compactActions,
    icon: 'mail',
    id: 'connect-personal-email',
    label: t('emailAddresses.connectPersonal'),
    onSelect: () => setConnectingPersonal(true),
    primary: !canManageTeam,
    priority: 1,
  }] : []
  if (canManageTeam && tab === 'addresses') actions.unshift({
    compact: compactActions,
    icon: 'plus',
    id: 'add-email-address',
    label: t('emailAddresses.add'),
    onSelect: () => void navigate(ADD_EMAIL_ADDRESS_PATH),
    primary: true,
    priority: 2,
  })

  return (
    <HelpRailLayout
      onOpen={() => rail.setOpen(true)} onClose={() => rail.setOpen(false)}
      open={rail.open}
      rail={(
        <HelpRail id="email-addresses-help" onClose={() => rail.setOpen(false)}>
          <HelpRailSection title={t('emailAddresses.helpTitle')}>
            {t(canManageTeam ? 'emailAddresses.help' : 'emailAddresses.personalHelp')}
          </HelpRailSection>
        </HelpRail>
      )}
      wide={rail.wide}
    >
      <ScreenHeader
        actions={actions}
        leading={<Icon name="mail" />}
        subtitle={canManageTeam && teamName ? t('emailAddresses.subtitle', { team: teamName }) : undefined}
        title={t('emailAddresses.title')}
      />
      <PageBody>
        {showSignatures ? (
          <TabBar
            ariaLabel={t('emailAddresses.title')}
            items={[
              { label: t('emailAddresses.tabs.addresses'), value: 'addresses' },
              { label: t('emailAddresses.tabs.signature'), value: 'signature' },
            ]}
            onChange={selectTab}
            value={tab}
          />
        ) : null}
        {addingTeamAddress && !canManageTeam ? (
          <p>{t(isAdmin ? 'emailAddresses.chooseTeam' : 'emailAddresses.adminRequired')}</p>
        ) : null}
        {tab === 'signature' ? (
          <Suspense fallback={<Skeleton className="py-4" variant="detail" />}>
            <CompanySignaturePanel />
          </Suspense>
        ) : (
            <QueryState
              errorLabel={t('emailAddresses.loadError')}
              loadingLabel={t('emailAddresses.loading')}
              query={inventory}
            >
              {() => (
                <AccountsList
                  accounts={addresses}
                  empty={<EmptyState>{t(canManageTeam ? 'emailAddresses.empty' : 'page.emailEmpty')}</EmptyState>}
                  label={t('emailAddresses.title')}
                  pathFor={emailAddressPath}
                />
              )}
            </QueryState>
          )}
      </PageBody>
      {connectingPersonal ? (
        <Suspense fallback={null}>
          <ConnectMailboxDialog onClose={() => setConnectingPersonal(false)} open />
        </Suspense>
      ) : null}
    </HelpRailLayout>
  )
}
