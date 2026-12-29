import { SectionAccessMatrix } from './SectionAccessMatrix'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n/i18n'
import { useSearchParams } from 'react-router-dom'
import type { ProviderPerson, TeamInvitationRecord } from '@nessie/schemas'

import { UserAvatar } from '../../shared/UserAvatar'
import { memberDisplayName } from '../../../lib/member-display-name'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { TabBar } from '../../primitives/TabBar'
import { InlineSwitch } from '../../shared/InlineSwitch'
import { EmptyState } from '../../shared/EmptyState'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import {
  useMemberInvitations,
  useMemberRoster,
  type MemberRosterScope,
} from '../../../facades/users/member-roster'
import {
  AutomaticMembershipRulesPanel,
} from './AutomaticMembershipRulesPanel'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useTabParam } from '../../../navigation/useTabParam'
import { SettingsPanel, type SettingsTabHostProps } from '../../shared/SettingsPanel'
import { MemberInvitationDialog } from './MemberInvitationDialog'
import { MemberDetailsDialog } from './MemberDetailsDialog'
import { SupervisedConversationsDialog } from '../supervision/SupervisionDialogs'
import type { SupervisedMember } from '../supervision/SupervisedConversationsReader'
import { MemberInvitationDetailsDialog } from './MemberInvitationDetailsDialog'
import { TeamGuestsPanel } from './TeamGuestsPanel'
import { invitationSubtitle } from './invitation-subtitle'

export { invitationSubtitle }

/** A list of the roster on screen: its members, its invitations, or the people switched off. */
type RosterList = 'active' | 'pending' | 'deactivated'
type RosterTab = 'active' | 'pending' | 'automatic' | 'organisation' | 'guests'

// A tab's own list position: its cursor and page mean nothing on another tab.
const ROSTER_TAB_OWNED_PARAMS = ['cursor', 'direction', 'page', 'invite'] as const

/** Whether a list of people shows the ones switched off: the "Show inactive" switch. */
const PEOPLE_STATUS = ['active', 'deactivated'] as const

const LIST_LABELS = {
  active: 'members.activeMembers',
  deactivated: 'members.deactivatedMembers',
  pending: 'members.pendingInvitations',
} as const

const MEMBERS_TAB = { label: 'members.title', value: 'active', compactLabel: 'members.title' } as const

const PENDING_TAB = {
  label: 'members.pendingInvitations', value: 'pending', compactLabel: 'members.pending',
} as const

const AUTOMATIC_TAB = {
  label: 'automaticMembership.title', value: 'automatic', compactLabel: 'members.access',
} as const

const GUESTS_TAB = { label: 'members.guests.title', value: 'guests', compactLabel: 'members.guests.title' } as const

const ORGANISATION_TAB = {
  label: 'members.everyone', value: 'organisation', compactLabel: 'members.everyoneCompact',
} as const

const disclosure = <span aria-hidden="true" className="text-xl leading-none text-[color:var(--tx3)]">›</span>

/**
 * A row's line of detail: the address, the role at this scope, and — on the
 * organisation's roster — the teams the person is in, which is what the
 * organisation view is for.
 */
export const memberSubtitle = (member: ProviderPerson, scope: MemberRosterScope, t: (key: string) => string) => {
  const rawRole = member[scope === 'organization' ? 'orgRole' : 'teamRole']
  const roleKey = rawRole ? `members.roles.${rawRole}` : undefined
  const role = roleKey && i18n.exists(roleKey, { ns: 'settings' }) ? t(roleKey) : rawRole
  const teams = scope === 'organization' && member.teams
    ? member.teams.length > 0 ? member.teams.map((team) => team.name).join(', ') : t('members.teamSection.noTeam')
    : undefined
  return [member.email, scope === 'team' ? member.telephoneNumber : undefined,
    role, teams].filter(Boolean).join(' · ')
}

/** The roster read answered that this team has no counterpart at the sign-in provider. */
const teamNotLinked = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'TEAM_NOT_LINKED'

/**
 * The one roster of People, on an organisation bound to the sign-in provider:
 * the people in the team the viewer is working in, its pending invitations and
 * automatic team access. There is no choice of whose roster to show: another
 * team's is reached by switching team. The people switched off are rarely
 * looked at, so they are a "Show inactive" switch at the end of the tab row
 * rather than a tab.
 *
 * Whoever administers the organisation gets one more tab, Everyone, with the
 * organisation's whole roster — where a person's organisation role, their
 * teams and the hand-over of ownership are — and sees the organisation's
 * invitations and automatic-access rules on the same Pending and Automatic
 * tabs a team's administrator uses for the team's.
 */
export function useMembersRoster({ organisation, team }: {
  organisation: boolean; team?: { id: string; name: string }
}) {
  const { t } = useTranslation('settings')
  const { me, token } = useAuthSession()
  const [searchParams] = useSearchParams()
  const [inviteOpen, setInviteOpen] = useState(false)
  const [selectedMember, setSelectedMember] = useState<ProviderPerson | null>(null)
  const [selectedInvitation, setSelectedInvitation] = useState<TeamInvitationRecord | null>(null)
  const [readingMember, setReadingMember] = useState<SupervisedMember | null>(null)
  // Supervision is a fact of the working team, decided by its admins.
  const isAdmin = useIsOrganizationAdmin()
  // Every value the strip can hold, regardless of whether `canSeeAutomatic`
  // currently renders that pill — `?tab=automatic` must keep validating
  // while the permissions read that would confirm it is still in flight.
  // Invitations and automatic access have no roster of their own to need: they
  // are the team's with a team, and the organisation's for whoever administers it.
  const tabValues: readonly RosterTab[] = [
    ...(team ? ['active' as const] : []),
    ...(organisation ? ['organisation' as const] : []),
    'pending',
    'automatic',
    ...(team ? ['guests' as const] : []),
  ]
  // A different tab is a different list, so its cursor means nothing there —
  // cleared in the same replace rather than left to point at the wrong page.
  const [tab, setTab, , updateSearch] = useTabParam('tab', tabValues, team ? 'active' : 'organisation', {
    clears: [...ROSTER_TAB_OWNED_PARAMS, 'status'],
  })
  // "Show inactive": the same list, of the people switched off.
  const [status, setStatus] = useTabParam('status', PEOPLE_STATUS, 'active', { clears: ROSTER_TAB_OWNED_PARAMS })
  const everyone = tab === 'organisation'
  const people = tab === 'active' || everyone
  // The organisation's roster, and its invitations for whoever administers it; otherwise the team's.
  const scope: MemberRosterScope = everyone || (organisation && tab === 'pending') ? 'organization' : 'team'
  const list: RosterList | null = people ? status : tab === 'pending' ? 'pending' : null
  const teamId = scope === 'team' ? team?.id : undefined

  // The roster read also carries UOA's live verdict on what this person may do,
  // which is what decides whether the Automatic team access tab exists at all — so
  // it runs on that tab too, cheaply. What must NOT happen is the rules panel
  // being gated on it: `current` is null there, so no `QueryState` wraps the
  // panel and no pagination footer sits under it.
  const roster = useMemberRoster(
    scope,
    list === 'deactivated' ? 'DEACTIVATED' : 'ACTIVE',
    list !== 'pending',
    teamId,
  )
  const invitations = useMemberInvitations(scope, list === 'pending', teamId)
  const current = list === null ? null : list === 'pending' ? invitations : roster
  const permissions = (current ?? roster).query.data?.data.permissions
  const guestsTab = tab === 'guests' && team !== undefined
  const canInvite = permissions?.addMember === true && (list !== null || guestsTab)
  // A link can request the empty form. Only the live roster can grant access.
  const inviteRequested = (tab === 'active' || (!team && everyone)) && searchParams.get('invite') === '1'
  const closeInvite = () => {
    setInviteOpen(false)
    if (inviteRequested) updateSearch((params) => params.delete('invite'))
  }
  // A team's people from outside, with the projects they work in (docs/standards/project-guests.md).
  const canSeeGuests = Boolean(team) && me?.context.teamInterface !== 'family'
    && (permissions?.addMember === true || tab === 'guests')

  // The tab exists only where it can do something: the instance flag is on and
  // this person may administer members — of the organisation, or of the team.
  // A tab whose every request 404s or 403s is a doorway to nothing. It also
  // stays visible once selected, so a slow permissions read cannot make it
  // vanish under the person using it.
  const canSeeAutomatic = me?.features?.automaticMembership === true
    && (organisation || permissions?.addMember === true || tab === 'automatic')
  // Without a team roster, Everyone is the list the page opens on, so it leads.
  const tabs = [
    ...(team ? [MEMBERS_TAB] : [ORGANISATION_TAB]),
    PENDING_TAB,
    ...(canSeeAutomatic ? [AUTOMATIC_TAB] : []),
    ...(canSeeGuests ? [GUESTS_TAB] : []),
    ...(team && organisation ? [ORGANISATION_TAB] : []),
  ].map((item) => ({ ...item, compactLabel: t(item.compactLabel), label: t(item.label) }))
  const notLinked = teamNotLinked(roster.query.error)

  const members = roster.items
  const invitationsRows = invitations.items
  const tabPanelId = `members-tabpanel-${tab}`
  return { t, me, token, searchParams, inviteOpen, setInviteOpen, selectedMember, setSelectedMember,
    selectedInvitation, setSelectedInvitation, readingMember, setReadingMember, isAdmin, tab, setTab, status,
    setStatus, people, scope, list, teamId, roster, invitations, current, permissions, guestsTab, canInvite,
    inviteRequested, closeInvite, tabs, notLinked, members, invitationsRows, tabPanelId }
}

export const MembersRosterPanel = ({
  host,
  organisation,
  team,
}: {
  host?: SettingsTabHostProps
  /** The viewer administers the organisation, so its whole roster is one more tab. */
  organisation: boolean
  /** The working team, whose roster this is. Absent, the page opens on the organisation's. */
  team?: { id: string; name: string }
}) => {
  const { t, me, token, searchParams, inviteOpen, setInviteOpen, selectedMember, setSelectedMember,
    selectedInvitation, setSelectedInvitation, readingMember, setReadingMember, isAdmin, tab, setTab, status,
    setStatus, people, scope, list, teamId, roster, invitations, current, permissions, guestsTab, canInvite,
    inviteRequested, closeInvite, tabs, notLinked, members, invitationsRows, tabPanelId } =
    useMembersRoster({ organisation, team })
  return (
    <SettingsPanel footer={current ? <PaginationFooter
              canNext={current.canNext}
              canPrevious={current.canPrevious}


              label={current.label}
              onPageChange={current.onPageChange}
              onPageSizeChange={current.onPageSizeChange}
              page={current.page}
              pageCount={current.pageCount}
              pageSize={current.pageSize}
            /> : undefined}
      actions={canInvite ? [{
        id: 'invite-member',
        label: guestsTab ? t('members.guests.invite') : t('members.invitePeople'),
        onSelect: () => setInviteOpen(true),
        primary: true,
        priority: 1,
      }] : undefined}
      eyebrow={scope === 'organization' ? t('organization.organisation') : t('team.team')}
      host={host}
      title={t('members.title')}
    >
      <div className="grid w-full gap-8 py-4">
        {tab === 'active' && teamId && teamId === me?.context.teamId && me.context.teamInterface !== 'family'
          && permissions?.addMember === true ? <details>
            <summary className="cursor-pointer font-medium">{t('sectionAccess.defaults')}</summary>
            <SectionAccessMatrix teamId={teamId} />
          </details> : null}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          {/* One tab is no choice: a roster with only its members shows no strip. */}
          {tabs.length > 1 ? (
            <TabBar
              ariaLabel={t('members.status')}
              collapse="never"
              idPrefix="members"
              items={tabs}
              onChange={setTab}
              touchTarget
              value={tab}
            />
          ) : <span />}
          {people ? (
            <InlineSwitch
              checked={status === 'deactivated'}
              label={t('members.showInactive')}
              onChange={(checked) => setStatus(checked ? 'deactivated' : 'active')}
            />
          ) : null}
        </div>
        <section aria-labelledby={`members-tab-${tab}`} id={tabPanelId} role="tabpanel">
          {guestsTab && team ? (
            <TeamGuestsPanel canManage={permissions?.addMember === true} teamId={team.id} />
          ) : list === null ? (
            <AutomaticMembershipRulesPanel
              highlightedRuleId={searchParams.get('automaticMembershipRule')}
              // The organisation's rules for whoever administers it; the team's own for its administrator.
              scope={organisation ? 'organization' : 'team'}
              teamId={organisation ? undefined : team?.id}
            />
          ) : (
            <>
          <div className="mb-3.5 flex items-end justify-between gap-4">
            <div>
              <h2 className="text-[17px] font-semibold text-[color:var(--tx)]">
                {t(LIST_LABELS[list])}
              </h2>
              <p className="mt-1 text-sm text-[color:var(--tx2)]">
                {t(`members.descriptions.${list}.${scope}`)}
              </p>
            </div>
            {current?.total !== undefined ? (
              <span className="shrink-0 text-sm tabular-nums text-[color:var(--tx3)]">
                {t('members.total', { count: current.total })}
              </span>
            ) : null}
          </div>
          {notLinked && list !== 'pending' ? (
            <Notice tone="info">
              {t('members.teamNotLinked', { team: team?.name ?? t('team.team') })}
            </Notice>
          ) : (
          <QueryState
            errorLabel={list === 'pending' ? t('members.invitationsLoadFailed') : t('members.loadFailed')}
            loadingLabel={list === 'pending' ? t('members.loadingInvitations') : t('members.loadingMembers')}
            query={(current ?? roster).query}
          >
            {() => list === 'pending' ? (
              invitationsRows.length === 0 ? (
                <EmptyState title={t('members.noPendingInvitations')}>{t('members.pendingHelp')}</EmptyState>
              ) : (
                <RowList label={t('members.pendingInvitations')}>
                  {invitationsRows.map((invite) => {
                    const name = memberDisplayName(invite.name, invite.email) ?? t('members.invitation')
                    return (
                      <Row
                        className="px-5 py-3"
                        ariaLabel={t('members.openInvitation', { name: invite.name ?? invite.email ?? t('members.member') })}
                        key={invite.inviteId}
                        onClick={() => setSelectedInvitation(invite)}
                        subtitle={invitationSubtitle(invite, scope, i18n.resolvedLanguage ?? i18n.language, t)}
                        title={<span className="font-medium">{name}</span>}
                        trailing={disclosure}
                      />
                    )
                  })}
                </RowList>
              )
            ) : (
              members.length === 0 ? (
                <EmptyState title={list === 'active' ? t('members.noActiveMembers') : t('members.noDeactivatedMembers')}>
                  {list === 'active'
                    ? canInvite && t('members.inviteFirst')
                    : roster.query.data?.data.permissions.deactivateMember && t('members.deactivatedHelp')}
                </EmptyState>
              ) : (
                <RowList label={t(list === 'active' ? 'members.activeMembers' : 'members.deactivatedMembers')}>
                  {members.map((member) => {
                    const name = memberDisplayName(member.displayName, member.email) ?? t('members.unnamed')
                    return (
                      <Row
                        ariaLabel={t('members.openMember', { name })}
                        className="px-5 py-3"
                        key={member.uoaSub}
                        leading={(
                          <UserAvatar
                            avatarUrl={member.avatarImageUrl}
                            displayName={name}
                            size={40}
                            token={token}
                            // The subject-keyed picture relay answers for the
                            // working team's roster only.
                            uoaSub={scope === 'team' ? member.uoaSub : undefined}
                            userId={member.userId}
                          />
                        )}
                        onClick={() => setSelectedMember(member)}
                        subtitle={memberSubtitle(member, scope, t)}
                        title={<span className="font-medium">{name}</span>}
                        trailing={scope === 'team' && member.telephoneNumber
                          ? <span className="flex items-center gap-2">
                            <Pill tone="success" uppercase={false}>{t('telephone.verified')}</Pill>
                            {disclosure}</span> : disclosure}
                      />
                    )
                  })}
                </RowList>
              )
            )}
          </QueryState>
          )}
            </>
          )}
        </section>
      </div>
      <MemberInvitationDialog
        initialMode={guestsTab ? 'guest' : 'existing'}
        onClose={closeInvite}
        open={canInvite && (inviteOpen || inviteRequested)}
        scope={scope}
        {...(scope === 'team' && team ? { team: { id: team.id, name: team.name } } : {})}
      />
      {/* Each opening owns its save queue, including any changes still being sent after Close. */}
      <MemberDetailsDialog
        key={`${scope}:${teamId}:${selectedMember?.uoaSub}`}
        member={selectedMember}
        onClose={() => setSelectedMember(null)}
        open={selectedMember !== null}
        permissions={roster.query.data?.data.permissions}
        scope={scope}
        teamId={teamId}
        {...(scope === 'team' && isAdmin && teamId && teamId === me?.context.teamId
          ? { onReadConversations: setReadingMember } : {})}
      />
      <SupervisedConversationsDialog member={readingMember} onClose={() => setReadingMember(null)} />
      <MemberInvitationDetailsDialog
        canManage={invitations.query.data?.data.permissions.addMember === true}
        invitation={selectedInvitation}
        onClose={() => setSelectedInvitation(null)}
        scope={scope}
        teamId={teamId}
      />
    </SettingsPanel>
  )
}
