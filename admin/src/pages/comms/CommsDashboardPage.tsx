import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { ConversationsCard } from '../../components/features/comms/dashboard/ConversationsCard'
import { readDashboardRange, readDashboardTab, readMemberStatus, readPage } from '../../components/features/comms/dashboard/dashboard-format'
import { InboxCard } from '../../components/features/comms/dashboard/InboxCard'
import { LifecycleSection } from '../../components/features/comms/dashboard/LifecycleSection'
import { MergeSuggestionsCard } from '../../components/features/comms/dashboard/MergeSuggestionsCard'
import { TeamMembersCard } from '../../components/features/comms/dashboard/TeamMembersCard'
import { ClientsHelpRail } from '../../components/features/comms/setup/ClientsHelpRail'
import { ClientsIntroDialog } from '../../components/features/comms/setup/ClientsIntroDialog'
import { ClientsSetupGuide } from '../../components/features/comms/setup/ClientsSetupGuide'
import { isFirstTime, rememberIntroSeen, shouldIntroduce } from '../../components/features/comms/setup/clients-setup-state'
import { Icon } from '../../components/primitives/icons'
import { HelpButton, HelpRailLayout, useHelpRail } from '../../components/shared/HelpRail'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useCustomerAuthorities, useSelectCustomerAuthority } from '../../facades/comms-crm/hooks'
import { crmSaveFailure, DEEPCRM_DEFAULT_MAPPING } from '../../facades/comms-crm/setup-errors'
import { useCommsEndpoints } from '../../facades/comms/hooks'
import { useCommsOverviewFetching, useCommsOverviewLifecycle, useCommsOverviewQueue, useCommsOverviewTeam, useCommsOverviewTrend, useRefreshCommsOverview } from '../../facades/comms/overview'
import { useCommsTeams } from '../../facades/comms/teams'
import { formatRelativeTime } from '../../i18n/formatters'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useNow } from '../../hooks/useNow'
import { AddChannelDialog } from '../../components/features/comms/AddChannelDialog'

const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * The Clients home (docs/plans/2026-09-28-comms/dashboard.md §4 and §7). A
 * team with no channel yet reads the three setup steps where the cards will
 * be, behind an introduction the first time; a team at work reads lifecycle
 * stages, the merge suggestions waiting for an answer, the open queue beside
 * the people working it, and how many conversations opened and closed. Every
 * choice on it lives in the URL.
 */
export const CommsDashboardPage = () => {
  const { t, i18n } = useTranslation('comms')
  const { t: tCrm } = useTranslation('commsCrm')
  const single = useNavigationLayout() === 'single'
  const [params, setParams] = useSearchParams()
  const { me } = useAuthSession()
  const isAdmin = useIsOrganizationAdmin()
  const endpointsQuery = useCommsEndpoints()
  const authorities = useCustomerAuthorities()
  const { canConfigureCrm, endpoints, isLoading: teamsLoading, teams } = useCommsTeams()
  const help = useHelpRail('clients-home')
  const [addingChannel, setAddingChannel] = useState(false)

  // Set-up is read from structural facts: a channel the reader can see, and
  // the active team's chosen CRM. The introduction is this browser's memory.
  const activeTeamId = me?.context.teamId ?? ''
  const activeTeam = authorities.data?.teams.find((team) => team.id === activeTeamId)
  const activeAuthority = authorities.data?.authorities.find((row) => row.teamId === activeTeamId)
  const setup = {
    channels: endpoints,
    loaded: !teamsLoading && endpointsQuery.isSuccess,
    recordsProvider: activeAuthority?.provider ?? null,
  }
  const firstTime = isFirstTime(setup)
  const [introDecided, setIntroDecided] = useState(false)
  const [introOpen, setIntroOpen] = useState(false)
  useEffect(() => {
    if (introDecided || !setup.loaded) return
    setIntroDecided(true)
    if (shouldIntroduce(setup)) setIntroOpen(true)
    // The decision is made once, when the reads first land.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [introDecided, setup.loaded])
  const closeIntro = () => {
    rememberIntroSeen()
    setIntroOpen(false)
  }

  // One press sets the active team's records up on DeepCRM's standard template;
  // the Customer records page keeps the field names for a team that needs them.
  // A refusal is named in the step with the same sentence that page would use.
  const selectRecords = useSelectCustomerAuthority()
  const [recordsFailure, setRecordsFailure] = useState<string | null>(null)
  const useNessieRecords = () => {
    if (!activeTeam?.canConfigure) return
    setRecordsFailure(null)
    selectRecords.mutate({
      body: {
        displayNameAttribute: DEEPCRM_DEFAULT_MAPPING.displayNameAttribute,
        objectType: DEEPCRM_DEFAULT_MAPPING.objectType,
        provider: 'deepcrm',
      },
      teamId: activeTeamId,
    }, {
      onError: (cause) => setRecordsFailure(tCrm(`settings.${crmSaveFailure(cause, 'deepcrm').messageKey}`)),
    })
  }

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
  const lifecycle = useCommsOverviewLifecycle(teamId, !firstTime)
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

  const teamSelect = teams.length > 1 ? (
    <select
      aria-label={t('dashboard.teamLabel')}
      className="admin-input w-auto"
      onChange={(event) => update({
        team: event.target.value, inboxPage: null, memberTeam: null, memberPage: null, suggestionPage: null,
      })}
      value={teamId}
    >
      <option value="">{t('dashboard.allTeams')}</option>
      {teams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
  ) : null

  const cards = (
    <div className="@container grid w-full gap-4">
      {/* Which team, how fresh, and reading it again all act on the cards
          below, so they sit above them rather than in the header. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-[color:var(--tx3)]">
          {t('dashboard.lastUpdated', {
            time: updatedAt ? formatRelativeTime(new Date(Math.min(updatedAt, now)).toISOString(), i18n.language) : '—',
          })}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {teamSelect}
          <button className="admin-button admin-button-secondary admin-button-compact"
            disabled={fetching} onClick={() => void refresh()} type="button">
            <Icon name="refresh" size="sm" />
            {fetching ? t('dashboard.refreshing') : t('dashboard.refresh')}
          </button>
        </div>
      </div>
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
  )

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)}
      open={help.open}
      rail={<ClientsHelpRail onClose={() => help.setOpen(false)} />}
      wide={help.wide}
    >
      <div className="flex h-full min-h-0 flex-col bg-[color:var(--main)]">
        <ScreenHeader
          tabs={help.open ? undefined : (
            <div className="flex justify-end"><HelpButton onClick={() => help.setOpen(true)} /></div>
          )}
          title={t('dashboard.title')}
        />
        <div className="comms-dashboard-surface admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
          {!setup.loaded ? null : firstTime ? (
            <ClientsSetupGuide
              canAddChannel={isAdmin}
              canConfigureRecords={activeTeam?.canConfigure ?? false}
              channels={endpoints}
              mailboxesAvailable={(endpointsQuery.data?.availableMailboxes.length ?? 0) > 0}
              onAddChannel={() => setAddingChannel(true)}
              onUseNessieRecords={useNessieRecords}
              records={{
                canUseNessie: Boolean(activeTeam?.externalTeamId) && authorities.data?.deepCrmAvailable !== false,
                failure: recordsFailure,
                pending: selectRecords.isPending,
                provider: setup.recordsProvider,
              }}
            />
          ) : cards}
        </div>
      </div>
      <ClientsIntroDialog onClose={closeIntro} onStart={closeIntro} open={introOpen} />
      <AddChannelDialog
        availableMailboxes={endpointsQuery.data?.availableMailboxes ?? []}
        onClose={() => setAddingChannel(false)}
        open={addingChannel}
      />
    </HelpRailLayout>
  )
}

export default CommsDashboardPage
