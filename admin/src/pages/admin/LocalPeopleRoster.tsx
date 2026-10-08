import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { buildPeopleAgentsTree } from '../../components/features/members/people-agents-tree'
import { PausedPrivateAgentsBucket, UnassignedAgents } from '../../components/features/members/PersonAgents'
import { LocalAddMemberDialog } from '../../components/features/people/LocalAddMemberDialog'
import { LocalAddToTeamDialog } from '../../components/features/people/LocalAddToTeamDialog'
import { LocalPersonRow } from '../../components/features/people/LocalPersonRow'
import { TabBar } from '../../components/primitives/TabBar'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { QueryState } from '../../components/shared/QueryState'
import { RowList } from '../../components/shared/RowList'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useAgents, usePausedPrivateAgentCount } from '../../facades/agents/queries'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useLocalRoster, type MemberRosterScope } from '../../facades/users/member-roster'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/AuthSessionProvider'

const LOCAL_TABS = ['active', 'deactivated'] as const

// A tab's own list position: its cursor and page mean nothing on the other.
const TAB_OWNED_PARAMS = ['cursor', 'direction', 'page'] as const

type LocalPeopleRosterProps = {
  host?: SettingsTabHostProps
  scope: MemberRosterScope
  /** The team a team-scoped roster shows. */
  team?: { id: string; name: string }
}

/**
 * People on an install with no sign-in provider, at the organisation's scope
 * or any team's: the install is the authority for its own people, so the
 * roster is its own rows (`GET /api/people`), each person with their role,
 * their teams and, at the organisation's scope, the agents they steward. The
 * owner changes roles and access at the organisation's scope, adds members
 * there, and adds people to a team at that team's; anybody else reading a
 * roster sees those controls greyed, saying who holds them.
 */
export const LocalPeopleRoster = ({ host, scope, team }: LocalPeopleRosterProps) => {
  const { t } = useTranslation('operations')
  const { me, token } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const [tab, setTab] = useTabParam('tab', LOCAL_TABS, 'active', { clears: TAB_OWNED_PARAMS })
  const roster = useLocalRoster(scope, tab === 'deactivated' ? 'DEACTIVATED' : 'ACTIVE', true, team?.id)
  const permissions = roster.query.data?.data.permissions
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

  if (!me) return null

  const emptyLabel = tab === 'deactivated'
    ? t('adminPages.deactivatedEmpty')
    : scope === 'team'
      ? t('adminPages.teamPeopleEmpty', { team: team?.name ?? t('adminPages.teamPlaceholder') })
      : t('adminPages.peopleEmpty')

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
        <TabBar
          ariaLabel={t('adminPages.memberStatus')}
          collapse="never"
          idPrefix={`local-members-${scope}`}
          items={[
            { compactLabel: t('adminPages.active'), label: t('adminPages.activeMembers'), value: 'active' },
            { compactLabel: t('adminPages.inactive'), label: t('adminPages.deactivatedMembers'), value: 'deactivated' },
          ]}
          onChange={setTab}
          touchTarget
          value={tab}
        />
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
                  canManage={permissions?.changeRole === true}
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
