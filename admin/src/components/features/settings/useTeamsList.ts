import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePageSizePreference } from '../../../facades/pagination/usePageSizePreference'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useTeamMemberCounts, useTeams } from '../../../facades/projects/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'

export function useTeamsList() {
  const { t: commonT } = useTranslation('common')
  const { t } = useTranslation('operations')
  const { me, token } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const canManage = isOrganizationAdmin || (me?.user.roleIds.includes('admin') ?? false)
  const teams = useTeams()
  const memberCounts = useTeamMemberCounts()
  // The list is the shell's; its counts are this page's own read.
  const rows = (teams.data ?? []).filter((team) => canManage || team.id === me?.context.teamId)
    .map((team) => ({ ...team, memberCount: memberCounts.data?.get(team.id) ?? null }))
  const navigate = useOpenRoute()
  const [pageSize, setPageSize] = usePageSizePreference('teams')
  const [requestedPage, setPage] = useState(0)
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const page = Math.min(requestedPage, pageCount - 1)
  const pageRows = rows.slice(page * pageSize, (page + 1) * pageSize)

  const footer = {
    canNext: page < pageCount - 1, canPrevious: page > 0, page, pageCount, pageSize,
    label: rows.length ? commonT('pagination.rangeOf', {
      start: page * pageSize + 1, end: Math.min((page + 1) * pageSize, rows.length), total: rows.length,
    }) : t('adminPages.noTeams'),
    onPageChange: setPage, onPageSizeChange: (size: number) => { setPageSize(size); setPage(0) },
  }
  const open = (id: string) => navigate('/admin/teams/' + encodeURIComponent(id) + (canManage ? '' : '?tab=phoneNumbers'))
  const describe = (team: typeof rows[number]) => team.organizationWide && !team.externallyManaged
    ? t('adminPages.everyoneInOrganization')
    : team.memberCount === null ? undefined : t('adminPages.memberCount', { count: team.memberCount })
  return { t, teams, token, pageRows, footer, open, describe }
}
