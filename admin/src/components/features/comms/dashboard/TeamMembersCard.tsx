import type { UseQueryResult } from '@tanstack/react-query'
import type { CommsOverviewTeam, CommsOverviewTeamMember } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { CommsTeam } from '../../../../facades/comms/teams'
import { commsInboxPath } from '../../../../layouts/admin-shell/comms-menu'
import type { PresenceState } from '../../../../lib/api-client'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { usePresenceLookup } from '../../../../providers/PresenceProvider'
import { QueryState } from '../../../shared/QueryState'
import { UserAvatar } from '../../../shared/UserAvatar'
import { DashboardCard, DashboardPager } from './DashboardCard'
import { MEMBER_STATUSES, pageOf, sortTeamMembers } from './dashboard-format'
import { DASHBOARD_ROW_CLASS } from './InboxCard'

type MemberFilters = {
  /** The page-wide team, when one is chosen; the card's own select is then hidden. */
  pageTeamId: string
  memberTeamId: string
  status: PresenceState | ''
  page: number
}

export const TeamMembersCard = ({
  filters, onFilters, team, teams,
}: {
  filters: MemberFilters
  onFilters: (next: Partial<Pick<MemberFilters, 'memberTeamId' | 'status' | 'page'>>) => void
  team: UseQueryResult<CommsOverviewTeam>
  teams: CommsTeam[]
}) => {
  const { t, i18n } = useTranslation('comms')
  const { token } = useAuthSession()
  const presenceOf = usePresenceLookup()
  const stateOf = (member: CommsOverviewTeamMember): PresenceState =>
    presenceOf(member.userId)?.state ?? 'offline'
  const members = sortTeamMembers(team.data?.members ?? [], stateOf, i18n.language)
    .filter((member) => !filters.status || stateOf(member) === filters.status)
  const page = pageOf(members, filters.page)
  const scopedTeam = filters.pageTeamId || filters.memberTeamId
  const controls = (
    <>
      {teams.length > 1 && !filters.pageTeamId ? (
        <select
          aria-label={t('dashboard.teamLabel')}
          className="admin-input admin-input-compact"
          onChange={(event) => onFilters({ memberTeamId: event.target.value, page: 1 })}
          value={filters.memberTeamId}
        >
          <option value="">{t('dashboard.allTeams')}</option>
          {teams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      ) : null}
      <select
        aria-label={t('dashboard.members.statusLabel')}
        className="admin-input admin-input-compact"
        onChange={(event) => onFilters({
          status: MEMBER_STATUSES.find((status) => status === event.target.value) ?? '', page: 1,
        })}
        value={filters.status}
      >
        <option value="">{t('dashboard.members.allStatuses')}</option>
        {MEMBER_STATUSES.map((status) => (
          <option key={status} value={status}>{t(`dashboard.members.status.${status}`)}</option>
        ))}
      </select>
    </>
  )
  return (
    <DashboardCard
      controls={controls}
      footer={(
        <DashboardPager onPage={(next) => onFilters({ page: next })} page={page.page} pageCount={page.pageCount} />
      )}
      labelId="comms-dashboard-members"
      title={t('dashboard.members.title')}
    >
      <div className="mt-3 flex min-h-[300px] flex-col">
        <QueryState
          errorLabel={t('dashboard.members.error')}
          loadingLabel={t('dashboard.members.loading')}
          query={team}
        >
          {() => page.rows.length > 0 ? page.rows.map((member) => {
            const presence = member.userId ? presenceOf(member.userId) : null
            const state = presence?.state ?? 'offline'
            const openPath = member.userId ? commsInboxPath({
              view: 'all', state: 'open', assignee: member.userId, ...(scopedTeam ? { team: scopedTeam } : {}),
            }) : null
            return (
              <div
                className={`${DASHBOARD_ROW_CLASS} flex items-center gap-3 px-2`}
                key={member.uoaSub ?? member.userId ?? member.label}
              >
                <UserAvatar
                  displayName={member.label}
                  showPresence={Boolean(member.userId)}
                  size={36}
                  token={token}
                  {...(member.userId ? { userId: member.userId } : member.uoaSub ? { uoaSub: member.uoaSub } : {})}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-[color:var(--tx)]">{member.label}</div>
                  {member.openAssigned > 0 && openPath ? (
                    <Link className="block truncate text-[13px] text-[color:var(--tx3)] hover:underline" to={openPath}>
                      {t('dashboard.members.open', { count: member.openAssigned })}
                    </Link>
                  ) : (
                    <div className="truncate text-[13px] text-[color:var(--tx3)]">{t('dashboard.members.none')}</div>
                  )}
                </div>
                <span className="flex max-w-[45%] shrink-0 items-center gap-1 truncate text-[13px] text-[color:var(--tx3)]">
                  {presence?.statusEmoji ? <span aria-hidden="true">{presence.statusEmoji}</span> : null}
                  <span className="truncate">{presence?.statusLabel || t(`dashboard.members.status.${state}`)}</span>
                </span>
              </div>
            )
          }) : (
            <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">
              {filters.status ? t('dashboard.members.noMatch') : t('dashboard.members.empty')}
            </div>
          )}
        </QueryState>
      </div>
    </DashboardCard>
  )
}
