import { useTranslation } from 'react-i18next'
import { TeamAvatar } from '../../components/primitives/TeamAvatar'
import { QueryState } from '../../components/shared/QueryState'
import { Row, RowList } from '../../components/shared/RowList'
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
  const { t } = useTranslation('operations')
  const { me, token } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const canManage = isOrganizationAdmin || (me?.user.roleIds.includes('admin') ?? false)
  const teams = useTeams()
  const rows = teams.data ?? []

  return (
    <SettingsPanel eyebrow={t('adminPages.organisation')} title={t('adminPages.teams')}>
      {canManage ? (
        <QueryState
          emptyLabel={t('adminPages.noTeams')}
          errorLabel={t('adminPages.teamsLoadFailed')}
          isEmpty={rows.length === 0}
          loadingLabel={t('adminPages.teamsLoading')}
          query={teams}
        >
          {() => (
            <RowList label={t('adminPages.teams')}>
              {rows.map((team) => (
                <Row
                  href={`/admin/teams/${encodeURIComponent(team.id)}`}
                  key={team.id}
                  leading={<TeamAvatar label={team.name} size={36} teamId={team.id} token={token} />}
                  subtitle={team.memberCount === undefined
                    ? undefined
                    : t('adminPages.memberCount', { count: team.memberCount })}
                  title={team.name}
                  trailing={<span className="text-sm text-[color:var(--lnk)]">{t('adminPages.open')}</span>}
                />
              ))}
            </RowList>
          )}
        </QueryState>
      ) : (
        <p className="text-sm text-[color:var(--tx2)]">
          {t('adminPages.teamsRefusal')}
        </p>
      )}
    </SettingsPanel>
  )
}
