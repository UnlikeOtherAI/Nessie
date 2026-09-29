import { RotateCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { ConversationsCard } from '../../components/features/comms/dashboard/ConversationsCard'
import {
  readDashboardRange, readDashboardTab, readMemberStatus, readPage, timeZoneOffsetLabel,
} from '../../components/features/comms/dashboard/dashboard-format'
import { InboxCard } from '../../components/features/comms/dashboard/InboxCard'
import { LifecycleSection } from '../../components/features/comms/dashboard/LifecycleSection'
import { MergeSuggestionsCard } from '../../components/features/comms/dashboard/MergeSuggestionsCard'
import { TeamMembersCard } from '../../components/features/comms/dashboard/TeamMembersCard'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import {
  useCommsOverviewFetching,
  useCommsOverviewLifecycle,
  useCommsOverviewQueue,
  useCommsOverviewTeam,
  useCommsOverviewTrend,
  useRefreshCommsOverview,
} from '../../facades/comms/overview'
import { useCommsTeams } from '../../facades/comms/teams'
import { formatRelativeTime } from '../../i18n/formatters'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useNow } from '../../hooks/useNow'

const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

/** "Last updated …" and "Time zone · …": two small lines, read, never pressed. */
const UpdatedLines = ({ now, updatedAt }: { now: number; updatedAt: number }) => {
  const { t, i18n } = useTranslation('comms')
  return (
    <div className="flex flex-col text-xs leading-tight text-[color:var(--tx3)] sm:items-end">
      <span>
        {t('dashboard.lastUpdated', {
          time: updatedAt ? formatRelativeTime(new Date(Math.min(updatedAt, now)).toISOString(), i18n.language) : '—',
        })}
      </span>
      <span>{t('dashboard.timeZone', { zone: TIME_ZONE, offset: timeZoneOffsetLabel(TIME_ZONE, new Date(now)) })}</span>
    </div>
  )
}

/**
 * The Clients home (docs/plans/2026-09-28-comms/dashboard.md §4): lifecycle
 * stages, the merge suggestions waiting for an answer, the open queue beside
 * the people working it, and how many conversations opened and closed. Every
 * choice on it lives in the URL.
 */
export const CommsDashboardPage = () => {
  const { t } = useTranslation('comms')
  const single = useNavigationLayout() === 'single'
  const [params, setParams] = useSearchParams()
  const { canAddChannel, canConfigureCrm, endpoints, isLoading: teamsLoading, teams } = useCommsTeams()
  // A linked team is trusted until the team list arrives (the server refuses
  // one the reader cannot see); after that an unknown team reads as All teams.
  const known = (value: string | null) =>
    value && (teamsLoading || teams.some((team) => team.id === value)) ? value : ''
  const teamId = known(params.get('team'))
  const memberTeamId = known(params.get('memberTeam'))
  const range = readDashboardRange(params.get('range'))
  const tab = readDashboardTab(params.get('tab'))
  const inboxPage = readPage(params.get('inboxPage'))
  const memberStatus = readMemberStatus(params.get('memberStatus'))
  const memberPage = readPage(params.get('memberPage'))
  const suggestionPage = readPage(params.get('suggestionPage'))
  const lifecycle = useCommsOverviewLifecycle(teamId)
  const queue = useCommsOverviewQueue(tab, inboxPage, teamId)
  const team = useCommsOverviewTeam(teamId || memberTeamId)
  const trend = useCommsOverviewTrend(range, TIME_ZONE, teamId)
  const refresh = useRefreshCommsOverview()
  const fetching = useCommsOverviewFetching()
  const now = useNow(30_000)
  const updatedAt = Math.max(
    lifecycle.dataUpdatedAt, queue.dataUpdatedAt, team.dataUpdatedAt, trend.dataUpdatedAt,
  )

  // Filters and pages are what the screen shows, not places: `replace`, and a
  // default is written as no parameter at all.
  const update = (values: Record<string, string | number | null>) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    for (const [key, value] of Object.entries(values)) {
      if (value === null || value === '' || value === 1) next.delete(key)
      else next.set(key, String(value))
    }
    return next
  }, { replace: true })

  const teamSelect = (measuring: boolean): ReactNode => teams.length > 1 ? (
    <select
      aria-hidden={measuring || undefined}
      aria-label={t('dashboard.teamLabel')}
      className="admin-input admin-page-custom-action w-auto"
      onChange={(event) => update({
        team: event.target.value, inboxPage: null, memberTeam: null, memberPage: null, suggestionPage: null,
      })}
      tabIndex={measuring ? -1 : undefined}
      value={teamId}
    >
      <option value="">{t('dashboard.allTeams')}</option>
      {teams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
  ) : null
  const refreshAction: PageHeaderAction = {
    disabled: fetching,
    id: 'refresh',
    label: fetching ? t('dashboard.refreshing') : t('dashboard.refresh'),
    onSelect: () => void refresh(),
    outlineIcon: RotateCw,
    collapse: 'never',
    priority: 30,
  }
  const actions: PageHeaderAction[] = single ? [refreshAction] : [
    ...(teams.length > 1 ? [{
      id: 'team', kind: 'custom' as const, label: t('dashboard.teamLabel'), collapse: 'never' as const,
      priority: 10, render: teamSelect,
    }] : []),
    {
      id: 'updated', kind: 'custom', label: t('dashboard.updatedLabel'), collapse: 'never', priority: 20,
      render: () => <UpdatedLines now={now} updatedAt={updatedAt} />,
    },
    refreshAction,
  ]

  return (
    <div className="flex h-full min-h-0 flex-col bg-[color:var(--main)]">
      <ScreenHeader
        actions={actions}
        subtitleContent={single ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <UpdatedLines now={now} updatedAt={updatedAt} />
            {teamSelect(false)}
          </div>
        ) : undefined}
        title={t('dashboard.title')}
      />
      <div className="comms-dashboard-surface admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        {/* The cards restack on the page's own width, not the window's: the
            pinned Clients menu takes a third of a 1024px window. */}
        <div className="@container grid w-full gap-4">
          <LifecycleSection
            canConfigureCrm={canConfigureCrm}
            lifecycle={lifecycle}
            onTeam={(next) => update({ team: next, inboxPage: null, memberPage: null, suggestionPage: null })}
            single={single}
            teams={teams}
          />
          <MergeSuggestionsCard
            onPage={(page) => update({ suggestionPage: page })}
            onReview={(id) => update({ review: id })}
            page={suggestionPage}
            review={params.get('review')}
            teamId={teamId}
          />
          <div className="grid gap-4 @min-[760px]:grid-cols-2">
            <InboxCard
              canAddChannel={canAddChannel}
              hasAccounts={endpoints.length > 0}
              now={now}
              onPage={(page) => update({ inboxPage: page })}
              onTab={(next) => update({ tab: next === 'open' ? null : next, inboxPage: null })}
              queue={queue}
              tab={tab}
              teamId={teamId}
            />
            <TeamMembersCard
              filters={{ pageTeamId: teamId, memberTeamId, status: memberStatus, page: memberPage }}
              onFilters={(next) => update({
                ...(next.memberTeamId !== undefined ? { memberTeam: next.memberTeamId } : {}),
                ...(next.status !== undefined ? { memberStatus: next.status } : {}),
                ...(next.page !== undefined ? { memberPage: next.page } : {}),
              })}
              team={team}
              teams={teams}
            />
          </div>
          <ConversationsCard
            onRange={(days) => update({ range: days === 14 ? null : days })}
            range={range}
            trend={trend}
          />
        </div>
      </div>
    </div>
  )
}

export default CommsDashboardPage
