import { useOpenRoute } from '../../navigation/useOpenRoute'
import { usePageSizePreference } from '../../facades/pagination/usePageSizePreference'
import { useTranslation } from 'react-i18next'
import { TeamAvatar } from '../../components/shared/TeamAvatar'
import { QueryState } from '../../components/shared/QueryState'
import { DataTable } from '../../components/shared/DataTable'
import { OrganizationWideMarker } from '../../components/shared/OrganizationWideMarker'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { useState } from 'react'

import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'

/**
 * Admin › Teams: every team, each opening its own page — its name, address and
 * picture, where its calls are hosted, and what it sets over the organisation's
 * defaults. Every team is edited from its own page, so no page picks a team
 * from a dropdown any more.
 */
export const TeamsPage = () => {
  const { t: commonT } = useTranslation('common')
  const { t } = useTranslation('operations')
  const { t: settingsT } = useTranslation('settings')
  const { me, token } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const canManage = isOrganizationAdmin || (me?.user.roleIds.includes('admin') ?? false)
  const teams = useTeams()
  const rows = (teams.data ?? []).filter((team) => canManage || team.id === me?.context.teamId)
  const navigate = useOpenRoute()
  const [pageSize, setPageSize] = usePageSizePreference('teams')
  const [requestedPage, setPage] = useState(0)
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const page = Math.min(requestedPage, pageCount - 1)
  const pageRows = rows.slice(page * pageSize, (page + 1) * pageSize)

  return (
    <SettingsPanel eyebrow={t('adminPages.organisation')} title={t('adminPages.teams')}
      footer={<PaginationFooter canNext={page < pageCount - 1} canPrevious={page > 0}
        label={rows.length ? commonT('pagination.rangeOf', { start: page * pageSize + 1, end: Math.min((page + 1) * pageSize, rows.length), total: rows.length }) : t('adminPages.noTeams')}
        onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(0) }}
        page={page} pageCount={pageCount} pageSize={pageSize} />}>
        <QueryState
          emptyLabel={t('adminPages.noTeams')}
          errorLabel={t('adminPages.teamsLoadFailed')}
          isEmpty={rows.length === 0}
          loadingLabel={t('adminPages.teamsLoading')}
          query={teams}
        >
          {() => (
            <DataTable columns={[{
              key: 'team', header: settingsT('team.teamName'), render: (team) => (
                <div className="flex items-center gap-3">
                  <TeamAvatar label={team.name ?? settingsT('team.teamNameUnavailable')} size={36} teamId={team.id} token={token} />
                  <div className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="break-words font-medium">{team.name ?? settingsT('team.teamNameUnavailable')}</span>
                      {team.organizationWide && !team.externallyManaged ? <OrganizationWideMarker /> : null}
                    </span>
                    {team.organizationWide && !team.externallyManaged ? <span className="block text-xs text-[color:var(--tx3)]">
                      {t('adminPages.everyoneInOrganization')}
                    </span> : team.memberCount === undefined ? null : <span className="block text-xs text-[color:var(--tx3)]">
                      {team.memberCount === null
                        ? t('adminPages.memberCountUnavailable')
                        : t('adminPages.memberCount', { count: team.memberCount })}
                    </span>}
                  </div>
                </div>
              ),
            }]} expandable={false} label={t('adminPages.teams')} layout="fixed"
              onRowClick={(team) => navigate(`/admin/teams/${encodeURIComponent(team.id)}`
                + (canManage ? '' : '?tab=phoneNumbers'))}
              rowActionLabel={(team) => `${t('adminPages.open')}: ${team.name ?? settingsT('team.teamNameUnavailable')}`}
              rowKey={(team) => team.id} rows={pageRows} />
          )}
        </QueryState>
    </SettingsPanel>
  )
}
