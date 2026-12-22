import { useTeamsList } from '../../components/features/settings/useTeamsList'
import { useTranslation } from 'react-i18next'
import { TeamAvatar } from '../../components/shared/TeamAvatar'
import { QueryState } from '../../components/shared/QueryState'
import { DataTable } from '../../components/shared/DataTable'
import { OrganizationWideMarker } from '../../components/shared/OrganizationWideMarker'
import { PaginationFooter } from '../../components/shared/PaginationFooter'

import { SettingsPanel } from '../../components/shared/SettingsPanel'

/**
 * Admin › Teams: every team, each opening its own page — its name, address and
 * picture, where its calls are hosted, and what it sets over the organisation's
 * defaults. Every team is edited from its own page, so no page picks a team
 * from a dropdown any more.
 */
export const TeamsPage = () => {
  const { t, teams, token, pageRows, footer, open, describe } = useTeamsList()
  const { t: settingsT } = useTranslation('settings')
  return (
    <SettingsPanel eyebrow={t('adminPages.organisation')} title={t('adminPages.teams')}
      footer={<PaginationFooter {...footer} />}>
        <QueryState
          emptyLabel={t('adminPages.noTeams')}
          errorLabel={t('adminPages.teamsLoadFailed')}
          isEmpty={pageRows.length === 0}
          loadingLabel={t('adminPages.teamsLoading')}
          query={teams}
        >
          {() => (
            <DataTable columns={[{
              key: 'team', header: settingsT('team.teamName'), render: (team) => (
                <div className="flex items-center gap-3">
                  <TeamAvatar label={team.name} size={36} teamId={team.id} token={token} />
                  <div className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="break-words font-medium">{team.name}</span>
                      {team.organizationWide && !team.externallyManaged ? <OrganizationWideMarker /> : null}
                    </span>
                    {describe(team) && <span className="block text-xs text-[color:var(--tx3)]">
                      {describe(team)}
                    </span>}
                  </div>
                </div>
              ),
            }]} expandable={false} label={t('adminPages.teams')} layout="fixed"
              onRowClick={(team) => open(team.id)}
              rowActionLabel={(team) => `${t('adminPages.open')}: ${team.name}`}
              rowKey={(team) => team.id} rows={pageRows} />
          )}
        </QueryState>
    </SettingsPanel>
  )
}
