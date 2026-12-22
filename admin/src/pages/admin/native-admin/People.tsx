import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invitationSubtitle, memberSubtitle, useMembersRoster } from '../../../components/features/settings/MembersRosterPanel'
import { memberDisplayName } from '../../../lib/member-display-name'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { usePeoplePage } from '../PeoplePage'
import { useAccountSection } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { LocalPeople } from './LocalPeople'
import { SectionAccess } from './PeopleAccess'
import { MemberDetails } from './MemberDetails'
import { Invitation, PendingInvitation } from './PeopleInvitations'
import { Guests } from './PeopleGuests'
import { AutomaticMembership } from './AutomaticMembership'

export type RosterProps = AdminPublisher & {
  title: string; organisation: boolean; team?: { id: string; name: string }
}

export default function People({ publish }: AdminPublisher) {
  const { t, settingsT, me, organization, teams, teamId, settled, bound, organisation, record, team } = usePeoplePage()
  const title = t('adminPages.people')
  const { state } = useAdminList()
  if (!me) return null
  if (!settled || organization.isError || (teamId && teams.isError)) {
    const query = organization.isError || !organization.isFetched ? organization : teams
    return <AdminContent publish={publish} title={title}
      items={state(query, settingsT('organization.teamsLoadFailed')) ?? [{ id: 'load', kind: 'loading' }]} />
  }
  if (!team && !organisation) return <AdminContent publish={publish} title={title}
    items={[record?.organizationWide ? { id: 'wide', kind: 'row', label: record.name,
      detail: t('adminPages.organizationWidePeople', { organization: organization.data?.name ?? t('adminPages.organisation') }) }
      : { id: 'denied', kind: 'empty', label: t('adminPages.peopleRefusal') }]} />
  const Roster = bound ? ProviderPeople : LocalPeople
  return <Roster key={team?.id ?? 'organisation'} {...{ publish, title, organisation, team }} />
}

function ProviderPeople({ title, publish, team, organisation }: RosterProps) {
  const { i18n } = useTranslation('settings')
  const { state, footer } = useAdminList()
  const [defaults, showDefaults] = useState(false)
  const { t, me, searchParams, inviteOpen, setInviteOpen, selectedMember, setSelectedMember,
    selectedInvitation, setSelectedInvitation, isAdmin, tab, setTab, status, setStatus, people, scope, list, teamId,
    roster, current, permissions, guestsTab, canInvite, inviteRequested, closeInvite, tabs, notLinked, members,
    invitationsRows } = useMembersRoster({ team, organisation })
  const items: AdminItem[] = [{ id: 'tabs', kind: 'tabs', label: t('members.status'), selected: tab,
    choices: tabs.map(({ label, value }) => ({ id: value, label, run: () => setTab(value) })) }]
  const section = useAccountSection({ title, publish, items })
  const manageSections = tab === 'active' && teamId && teamId === me?.context.teamId
    && me.context.teamInterface !== 'family' && permissions?.addMember
  if (people) items.push({ id: 'inactive', kind: 'switchRow', label: t('members.showInactive'),
    checked: status === 'deactivated', run: () => setStatus(status === 'deactivated' ? 'active' : 'deactivated') })
  if (manageSections) items.push({ id: 'sections', kind: 'row', label: t('sectionAccess.defaults'),
    run: () => showDefaults(true) })
  if (canInvite) items.push({ id: 'invite', kind: 'button', primary: true,
    label: t(guestsTab ? 'members.guests.invite' : 'members.invitePeople'), run: () => setInviteOpen(true) })
  const missing = notLinked && list !== 'pending'
  if (list && current) {
    items.push({ id: 'description', kind: 'row', label: t(`members.descriptions.${list}.${scope}`),
      detail: current.total === undefined ? undefined : t('members.total', { count: current.total }) })
    const pending = state(current.query, t(list === 'pending' ? 'members.invitationsLoadFailed' : 'members.loadFailed'))
    if (missing) items.push({ id: 'missing', kind: 'notice',
      label: t('members.teamNotLinked', { team: team?.name ?? t('team.team') }) })
    else if (pending) items.push(...pending)
    else if (list === 'pending') {
      for (const invite of invitationsRows) items.push({ id: 'invite-' + invite.inviteId, kind: 'row',
        label: memberDisplayName(invite.name, invite.email) ?? t('members.invitation'),
        detail: invitationSubtitle(invite, scope, i18n.resolvedLanguage ?? i18n.language, t),
        run: () => setSelectedInvitation(invite) })
      if (!invitationsRows.length) items.push({ id: 'none', kind: 'empty', label: t('members.noPendingInvitations'),
        detail: t('members.pendingHelp') })
    } else {
      for (const member of members) items.push({ id: 'member-' + member.uoaSub, kind: 'row', avatar: true,
        label: memberDisplayName(member.displayName, member.email) ?? t('members.unnamed'),
        detail: memberSubtitle(member, scope, t), run: () => setSelectedMember(member),
        meta: scope === 'team' && member.telephoneNumber ? t('telephone.verified') : undefined })
      if (!members.length) items.push({ id: 'none', kind: 'empty',
        label: t(list === 'active' ? 'members.noActiveMembers' : 'members.noDeactivatedMembers'),
        detail: t(list === 'active' ? 'members.inviteFirst' : 'members.deactivatedHelp') })
    }
    if (!missing && !pending) items.push(...footer(current, true))
  }
  const frame = { publish, title, items }
  if (manageSections && defaults) return <SectionAccess teamId={teamId}
    {...section(t('sectionAccess.defaults'), () => showDefaults(false))} />
  if (canInvite && (inviteOpen || inviteRequested)) return <Invitation frame={frame} scope={scope}
    team={scope === 'team' ? team : undefined} close={closeInvite} guest={guestsTab}
    automatic={() => { closeInvite(); setTab('automatic') }} />
  const invitation = invitationsRows.find(row => row.inviteId === selectedInvitation?.inviteId)
  if (list === 'pending' && invitation) return <PendingInvitation {...frame} scope={scope} invitation={invitation}
    teamId={teamId} canManage={canInvite} onClose={() => setSelectedInvitation(null)} />
  const member = members.find(row => row.uoaSub === selectedMember?.uoaSub)
  if (people && member && !missing && roster.query.isSuccess) return <MemberDetails {...frame}
    key={member.uoaSub} {...{ member, teamId, scope }} permissions={roster.query.data.data.permissions}
    onClose={() => setSelectedMember(null)}
    canSupervise={scope === 'team' && isAdmin && !!teamId && teamId === me?.context.teamId} />
  if (guestsTab && team && tabs.some(item => item.value === 'guests')) {
    return <Guests {...frame} teamId={team.id} canManage={permissions?.addMember === true} />
  }
  if (tab === 'automatic' && tabs.some(item => item.value === 'automatic')) {
    return <AutomaticMembership {...frame} scope={organisation ? 'organization' : 'team'}
      teamId={organisation ? undefined : team?.id} highlighted={searchParams.get('automaticMembershipRule')} />
  }
  if (!current) items.push({ id: 'denied', kind: 'empty', label: t('members.loadFailed') })
  return <AdminContent {...frame} />
}
