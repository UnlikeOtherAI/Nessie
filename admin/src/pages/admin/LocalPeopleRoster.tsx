import { SectionAccessMatrix } from '../../components/features/settings/SectionAccessMatrix'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { buildPeopleAgentsTree } from '../../components/features/members/people-agents-tree'
import { PausedPrivateAgentsBucket, UnassignedAgents } from '../../components/features/members/PersonAgents'
import { LocalAddMemberDialog } from '../../components/features/people/LocalAddMemberDialog'
import { LocalAddToTeamDialog } from '../../components/features/people/LocalAddToTeamDialog'
import { LocalPersonRow } from '../../components/features/people/LocalPersonRow'
import { TabBar } from '../../components/primitives/TabBar'
import { InlineSwitch } from '../../components/shared/InlineSwitch'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { QueryState } from '../../components/shared/QueryState'
import { RowList } from '../../components/shared/RowList'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useAgents, usePausedPrivateAgentCount } from '../../facades/agents/queries'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useLocalRoster, type MemberRosterScope } from '../../facades/users/member-roster'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/AuthSessionProvider'

/** Whether the list shows the people switched off: the "Show inactive" switch. */
const PEOPLE_STATUS = ['active', 'deactivated'] as const
type LocalTab = 'active' | 'organisation'

// A tab's own list position: its cursor and page mean nothing on the other.
const TAB_OWNED_PARAMS = ['cursor', 'direction', 'page'] as const

type LocalPeopleRosterProps = {
  host?: SettingsTabHostProps
  /** The viewer is the install's owner or admin, so its whole roster is one more tab. */
  organisation: boolean
  /** The working team, whose roster this is. Absent, the organisation's tab is all there is. */
  team?: { id: string; name: string }
}

/**
 * People on an install with no sign-in provider: the install is the authority
 * for its own people, so the roster is its own rows (`GET /api/v1/identity/people`). The
 * page is the working team's — who is in it, and adding somebody already on
 * the install to it. The owner or an admin gets one more tab, Everyone, with
 * each person's role, their teams and the agents they steward, where roles
 * and access change and new people are added. Anybody else reading the team's
 * roster sees its one control greyed, saying who holds it. The people switched
 * off are a "Show inactive" switch at the end of the tab row, not a tab.
 */
export function useLocalPeopleRoster({ organisation, team }: LocalPeopleRosterProps) {
  const { t } = useTranslation('operations')
  const { t: settingsT } = useTranslation('settings')
  const { me, token } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const tabValues: readonly LocalTab[] = [
    ...(team ? ['active' as const] : []), ...(organisation ? ['organisation' as const] : []),
  ]
  const [tab, setTab] = useTabParam('tab', tabValues, team ? 'active' : 'organisation', {
    clears: [...TAB_OWNED_PARAMS, 'status'],
  })
  // "Show inactive": the same list, of the people switched off.
  const [list, setList] = useTabParam('status', PEOPLE_STATUS, 'active', { clears: TAB_OWNED_PARAMS })
  const everyone = tab === 'organisation'
  const scope: MemberRosterScope = everyone ? 'organization' : 'team'
  const roster = useLocalRoster(
    scope, list === 'deactivated' ? 'DEACTIVATED' : 'ACTIVE', true, everyone ? undefined : team?.id,
  )
  const permissions = roster.query.data?.data.permissions
  const manageSections = team && scope === 'team' && team.id === me?.context.teamId && me.context.teamInterface !== 'family'
    && permissions?.manageSections === true ? team.id : undefined
  const [adding, setAdding] = useState(false)

  /*
   * A no-IdP install is the authority for its own people, so the
   * people-and-their-agents tree renders with local rows as the source. One
   * join, one renderer, two authoritative sources — never a second
   * implementation of the view. The agents, like the paused and unowned
   * buckets, describe the organisation, so they belong to its scope only: an
   * agent record names no team, and a team's roster listing a person's agents
   * from another team would say they work there.
   */
  const agentsQuery = useAgents({ enabled: scope === 'organization', scope: 'all' })
  const pausedPrivateAgentCount = usePausedPrivateAgentCount(isOrganizationAdmin && scope === 'organization')
  const tree = buildPeopleAgentsTree(
    roster.items.map((person) => ({ displayName: person.displayName, uoaSub: person.userId, userId: person.userId })),
    Array.isArray(agentsQuery.data) ? agentsQuery.data : [],
    { pausedPrivateAgentCount: scope === 'organization' ? pausedPrivateAgentCount.data?.count ?? 0 : 0 },
  )
  const agentsByUserId = new Map(tree.people.map((person) => [person.member.userId ?? '', person.agents]))

  const add = scope === 'organization'
    ? {
        allowed: permissions?.addMember === true,
        id: 'add-member',
        label: t('adminPages.addMember'),
        refusal: t('adminPages.addMemberRefusal'),
      }
    : {
        allowed: permissions?.addToTeam === true,
        id: 'add-to-team',
        label: t('adminPages.addToTeam'),
        refusal: t('adminPages.addToTeamRefusal'),
      }

  const emptyLabel = list === 'deactivated'
    ? t('adminPages.deactivatedEmpty')
    : scope === 'team'
      ? t('adminPages.teamPeopleEmpty', { team: team?.name ?? t('adminPages.teamPlaceholder') })
      : t('adminPages.peopleEmpty')

  return { t, settingsT, me, token, isOrganizationAdmin, tabValues, tab, setTab, list, setList, scope, roster,
    permissions, manageSections, adding, setAdding, tree, agentsByUserId, add, emptyLabel }
}

export const LocalPeopleRoster = ({ host, organisation, team }: LocalPeopleRosterProps) => {
  const { t, settingsT, me, token, isOrganizationAdmin, tabValues, tab, setTab, list, setList, scope, roster,
    permissions, manageSections, adding, setAdding, tree, agentsByUserId, add, emptyLabel } =
    useLocalPeopleRoster({ organisation, team })
  if (!me) return null
  return (
    <SettingsPanel footer={<PaginationFooter
          canNext={roster.canNext}
          canPrevious={roster.canPrevious}

          label={roster.label}
          onPageChange={roster.onPageChange}
          onPageSizeChange={roster.onPageSizeChange}
          page={roster.page}
          pageCount={roster.pageCount}
          pageSize={roster.pageSize}
        />}
      actions={permissions ? [{
        disabled: !add.allowed,
        id: add.id,
        label: add.label,
        onSelect: () => setAdding(true),
        primary: true,
        priority: 1,
        ...(add.allowed ? {} : { title: add.refusal }),
      }] : undefined}
      host={host}
      title={t('adminPages.people')}
    >
      <div className="grid w-full grid-cols-1 gap-4">
        {manageSections && <details>
          <summary className="cursor-pointer font-medium">{settingsT('sectionAccess.defaults')}</summary>
          <SectionAccessMatrix teamId={manageSections} />
        </details>}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          {/* One tab is no choice: a roster with only its members shows no strip. */}
          {tabValues.length > 1 ? (
            <TabBar
              ariaLabel={t('adminPages.memberStatus')}
              collapse="never"
              idPrefix="local-members"
              items={[
                { label: settingsT('members.title'), value: 'active' as const },
                {
                  compactLabel: settingsT('members.everyoneCompact'), label: settingsT('members.everyone'),
                  value: 'organisation' as const,
                },
              ]}
              onChange={setTab}
              touchTarget
              value={tab}
            />
          ) : <span />}
          <InlineSwitch
            checked={list === 'deactivated'}
            label={settingsT('members.showInactive')}
            onChange={(checked) => setList(checked ? 'deactivated' : 'active')}
          />
        </div>
        <QueryState
          emptyLabel={emptyLabel}
          errorLabel={t('adminPages.peopleLoadFailed')}
          isEmpty={roster.items.length === 0}
          loadingLabel={t('adminPages.peopleLoading')}
          query={roster.query}
        >
          {() => (
            <div data-testid="local-people">
            <RowList label={t('adminPages.people')}>
              {roster.items.map((person) => (
                <LocalPersonRow
                  sectionTeamId={manageSections}
                  canManage={permissions?.changeRole === true}
                  canSupervise={scope === 'team' && isOrganizationAdmin && team?.id === me.context.teamId}
                  canTransferOwnership={permissions?.transferOwnership === true}
                  isSelf={person.userId === me.user.id}
                  key={person.userId}
                  ownedAgents={scope === 'organization' ? agentsByUserId.get(person.userId) ?? [] : undefined}
                  person={person}
                  scope={scope}
                  token={token}
                />
              ))}
            </RowList>
            </div>
          )}
        </QueryState>

        {scope === 'organization' && (tree.pausedPrivateAgentCount > 0 || tree.teamOwned.length > 0) ? (
          <div className="border-t border-[color:var(--sep)] pt-4" data-testid="local-unassigned-agents">
            <PausedPrivateAgentsBucket count={tree.pausedPrivateAgentCount} />
            {tree.teamOwned.length > 0 ? (
              <UnassignedAgents
                agents={tree.teamOwned}
                emptyLabel={t('adminPages.none')}
                title={t('adminPages.teamManagedAgents')}
                token={token}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      {scope === 'organization' ? (
        <LocalAddMemberDialog onClose={() => setAdding(false)} open={adding} />
      ) : team ? (
        <LocalAddToTeamDialog onClose={() => setAdding(false)} open={adding} team={team} />
      ) : null}
    </SettingsPanel>
  )
}
