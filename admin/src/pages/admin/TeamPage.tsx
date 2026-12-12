import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { TabBar } from '../../components/primitives/TabBar'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { useTabParam } from '../../navigation/useTabParam'
import { TeamOverridesPage } from '../settings/team/TeamOverridesPage'
import { TeamProfilePage } from '../settings/team/TeamProfilePage'
import { TeamNumbersPanel } from '../../components/features/sms/TeamNumbers'
import { useAuthSession } from '../../providers/AuthSessionProvider'

type TeamTab = 'general' | 'overrides' | 'phoneNumbers'

const TEAM_TABS: readonly TeamTab[] = ['general', 'overrides', 'phoneNumbers']

/**
 * One team's page, reached from Admin › Teams. The team is the one the address
 * names — never the team the person happens to be working in — so every team
 * is edited from its own page. General is who the team is and where its calls
 * go; Overrides is what it sets over the organisation, each linking to the
 * page that owns the setting with this team already chosen. The team page
 * never re-implements a setting: AI models, Company connections and Keys are
 * those pages at this team's scope.
 */
export const TeamPage = () => {
  const { t: smsT } = useTranslation('sms')
  const { t: operationsT } = useTranslation('operations')
  const { t: shellT } = useTranslation('shell')
  const { teamId } = useParams<{ teamId: string }>()
  const navigate = useOpenRoute()
  const canManage = useIsOrganizationAdmin()
  const { me } = useAuthSession()
  const teams = useTeams()
  const visibleTabs = canManage ? TEAM_TABS : ['phoneNumbers'] as const
  const [tab, setTab] = useTabParam('tab', visibleTabs, canManage ? 'general' : 'phoneNumbers')
  const team = teams.data?.find((row) => row.id === teamId)

  const host: SettingsTabHostProps = {
    backLabel: shellT('navigation.parents.backTeams'),
    eyebrow: operationsT('adminPages.teams'),
    onBack: () => void navigate('/admin/teams'),
    tabs: team ? (
      <TabBar
        ariaLabel={operationsT('adminPages.teamSections')}
        items={visibleTabs.map((value) => ({
          label: value === 'phoneNumbers' ? smsT('phoneNumbers')
            : operationsT(value === 'general' ? 'adminPages.general' : 'adminPages.overrides'), value,
        }))}
        onChange={setTab}
        value={tab}
      />
    ) : undefined,
    title: team?.name ?? operationsT('adminPages.team'),
  }

  if (!canManage && me?.context.teamId !== teamId) {
    return (
      <SettingsPanel eyebrow={operationsT('adminPages.teams')} host={host}
        pending={teams.isLoading} title={operationsT('adminPages.team')}>
        <p className="text-sm text-[color:var(--tx2)]">
          {operationsT('adminPages.teamsRefusal')}
        </p>
      </SettingsPanel>
    )
  }

  if (!team) {
    // Loading, failure and a team this organisation does not have are states
    // of this screen, under its own header, never a fall-back to another team.
    return (
      <SettingsPanel eyebrow={operationsT('adminPages.teams')} host={host} title={operationsT('adminPages.team')}>
        <QueryState loadingVariant="detail"
          className="py-12"
          emptyLabel={operationsT('adminPages.teamUnavailable')}
          errorLabel={operationsT('adminPages.teamsLoadFailed')}
          isEmpty
          loadingLabel={operationsT('adminPages.teamLoading')}
          query={teams}
        >
          {() => null}
        </QueryState>
      </SettingsPanel>
    )
  }

  if (tab === 'overrides') return <TeamOverridesPage host={host} team={team} />
  if (tab === 'phoneNumbers') return <TeamNumbersPanel host={host} teamId={team.id} />
  return <TeamProfilePage host={host} team={team} />
}
