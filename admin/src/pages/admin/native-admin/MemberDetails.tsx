import { isAdminRole, type ProviderPerson, type MemberRosterPermissions } from '@nessie/schemas'
import { useState } from 'react'
import { useLocalInferenceControl } from '../../../components/features/local-inference/LocalInferenceEnablement'
import { useMemberDetails } from '../../../components/features/settings/MemberDetailsDialog'
import type { MemberRosterScope } from '../../../facades/users/member-roster'
import i18n from '../../../i18n/i18n'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { SectionAccess, TransferOwnership } from './PeopleAccess'
import { Supervision } from './PeopleSupervision'
import { useSaveStatus } from './useSaveStatus'

type Props = AccountFrame & {
  member: ProviderPerson; canSupervise: boolean; scope: MemberRosterScope
  permissions: MemberRosterPermissions | undefined; teamId?: string; onClose: () => void
}

export function MemberDetails({ member, scope, permissions, teamId, canSupervise, onClose, ...frame }: Props) {
  const { t, me, handoverOpen, setHandoverOpen, action, setAction, teamAccess, role, teamIds, error, setError,
    saveError, teams, roleOptions, isOwner, canChangeRole, canRemove, canToggleActivation, canChangeTeams, busy,
    autosave, chooseRole, toggleTeam, name, actionLabel, actionTitle, changeMembership } = useMemberDetails({
    member, scope, permissions, teamId, onClose, open: true,
  })
  const section = useAccountSection(frame)
  const [panel, show] = useState<'sections' | 'supervision' | 'inference'>()
  const back = () => show(undefined)
  const { state } = useAdminList()
  const status = useSaveStatus()
  const items: AdminItem[] = [{ id: 'about', kind: 'row', label: member.email ?? name,
    detail: t(scope === 'team' ? 'members.details.teamDescription' : 'members.details.organizationDescription') }]
  const roleName = (id: string) => i18n.exists('members.roles.' + id, { ns: 'settings' }) ? t('members.roles.' + id) : id
  const label = t(scope === 'team' ? 'members.details.role' : 'members.details.organizationRole')
  if (isOwner) items.push({ id: 'owner', kind: 'notice', label: t('members.details.ownsOrganization') })
  else if (canChangeRole) items.push({ id: 'role', kind: 'select', label, selected: role,
    choices: roleOptions.map(id => ({ id, label: roleName(id), run: () => chooseRole(id) })) })
  else items.push({ id: 'role', kind: 'row', label, detail: roleName(role),
    meta: t(permissions?.changeMemberRole ? 'members.details.noOtherRoles' : 'members.details.rolePermissionDenied') })
  if (scope === 'team' && member.status === 'ACTIVE' && teamId && teamId === me?.context.teamId
    && me.context.teamInterface !== 'family' && permissions?.addMember) {
    if (panel === 'sections') return <SectionAccess teamId={teamId} subject={member.uoaSub}
      {...section(t('sectionAccess.personal'), back)} />
    items.push({ id: 'sections', kind: 'row', label: t('sectionAccess.personal'), run: () => show('sections') })
  }
  if (scope === 'organization') {
    items.push({ id: 'teams', kind: 'row', label: t('members.details.teamAccess') })
    const pending = state(teamAccess, t('members.details.teamAccessLoadFailed'))
    if (pending) items.push(...pending)
    else if (!teams.length) items.push({ id: 'empty', kind: 'empty', label: t('members.details.noManagedTeams') })
    else {
      if (!canChangeTeams) items.push({ id: 'denied', kind: 'notice', label: t('members.details.teamPermissionDenied') })
      for (const team of teams) {
        const checked = teamIds.includes(team.id)
        items.push({ id: 'team-' + team.id, kind: 'switchRow', label: team.name, checked,
          run: canChangeTeams ? () => toggleTeam(team.id, !checked) : undefined })
      }
    }
    if (member.userId) {
      if (panel === 'inference') return <MemberInference {...section(name, back)} userId={member.userId} />
      items.push({ id: 'inference', kind: 'row', label: t('models.allowOwnComputers', { ns: 'settingsConnections' }),
        run: () => show('inference') })
    } else items.push({ id: 'unsigned', kind: 'notice', label: t('members.details.localOllamaHint') })
  }
  if (canSupervise && member.userId !== me?.user.id && !isAdminRole(member.teamRole) && !isAdminRole(member.orgRole)) {
    if (panel === 'supervision') return <Supervision {...section(name, back)}
      member={{ userId: member.userId ?? null, name }} />
    items.push({ id: 'supervise', kind: 'row', label: t('supervision.title'), run: () => show('supervision') })
  }
  items.push(...status('membership', autosave, saveError))
  if (scope === 'organization' && permissions?.transferOwnership && member.status === 'ACTIVE'
    && member.userId !== me?.user.id) {
    if (handoverOpen) return <TransferOwnership {...frame} memberId={member.uoaSub} name={name}
      cancel={() => setHandoverOpen(false)} done={onClose} />
    items.push({ id: 'transfer', kind: 'button', label: t('ownership.action'), run: () => setHandoverOpen(true) })
  }
  if (scope === 'team') {
    const activate = member.status === 'DEACTIVATED'
    if (canRemove) items.push({ id: 'remove', kind: 'button', danger: true, label: t('members.details.removeFromTeam'),
      run: () => setAction('remove') })
    if (canToggleActivation) items.push({ id: 'activation', kind: 'button', danger: !activate,
      label: t(activate ? 'members.details.reactivateInOrganization' : 'members.details.deactivateInOrganization'),
      run: () => setAction(activate ? 'reactivate' : 'deactivate') })
    if (action && (action === 'remove' ? canRemove : canToggleActivation)) {
      const close = () => { if (!busy) { setAction(null); setError(null) } }
      const confirm: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning',
        label: t('members.details.' + action + 'Body') }]
      if (error) confirm.push({ id: 'error', kind: 'notice', label: error, tone: 'danger' })
      confirm.push({ id: 'confirm', kind: 'button', label: actionLabel, disabled: busy, danger: action !== 'reactivate',
        run: () => void changeMembership() },
      { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: busy, run: close })
      return <AdminContent {...frame} sheet={{ title: actionTitle, items: confirm, close }} />
    }
  }
  return <AdminContent {...section(name, onClose)} items={items} />
}

function MemberInference({ userId, ...frame }: AccountFrame & { userId: string }) {
  const { t, settings, write, error, success, state, summary, commit } = useLocalInferenceControl({ userId, scope: 'user' })
  const { state: feedback } = useAdminList()
  const items: AdminItem[] = feedback(settings, t('models.policyLoadFailed')) ?? [
    { id: 'enable', kind: 'switchRow', label: t('models.allowOwnComputers'), checked: state.enabled, detail: summary,
      run: state.canEdit && !write.isPending ? () => commit(!state.enabled, state.lockedHere,
        t(state.enabled ? 'localInference.policy.disabled' : 'localInference.policy.enabled')) : undefined },
  ]
  if (error || success) items.push({ id: 'status', kind: 'notice', tone: error ? 'danger' : 'success',
    label: error || success || '' })
  return <AdminContent {...frame} items={items} />
}
