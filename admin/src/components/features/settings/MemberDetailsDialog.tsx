import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isAdminRole, isUoaGuestRole, type MemberRosterPermissions, type TeamMemberRecord } from '@nessie/schemas'
import i18n from '../../../i18n/i18n'

import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { OwnershipTransferDialog } from '../people/OwnershipTransferDialog'
import { Dialog } from '../../shared/Dialog'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { QueryState } from '../../shared/QueryState'
import { SwitchRow } from '../../shared/SwitchRow'
import { FormActions, FormError } from '../../shared/FormActions'
import { Select } from '../../shared/FormControls'
import { SaveStatus } from '../../shared/SaveStatus'
import { useAutosave } from '../../../hooks/useAutosave'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  useMemberTeamAccess,
  useRemoveTeamMember,
  useSetMemberActivation,
  useUpdateOrganizationMemberRole,
  useUpdateMemberTeamAccess,
  useUpdateTeamMemberRole,
  type MemberRosterScope,
} from '../../../facades/users/member-roster'
import { memberDisplayName } from '../../../lib/member-display-name'
import { LocalInferenceEnablement } from '../local-inference/LocalInferenceEnablement'
import { Notice } from '../../primitives/Notice'
import { SupervisionPanel } from '../supervision/SupervisionPanel'
import { SectionAccessMatrix } from './SectionAccessMatrix'
import { MemberAgentRulesPanels } from '../member-rules/MemberAgentRulesPanels'
import { memberDetailsCapabilities } from './member-details-capabilities'

type MemberDetailsDialogProps = {
  member: TeamMemberRecord | null
  onClose: () => void
  open: boolean
  permissions: MemberRosterPermissions | undefined
  scope: MemberRosterScope
  /** The team a team-scoped roster is showing: its role change and removal reach this team. */
  teamId?: string
  /**
   * Opens the supervisors' read for this member. Given on the working team's
   * roster to its admins; the dialog closes itself first, so the reader never
   * sits on top of it.
   */
  onReadConversations?: (member: { userId: string; name: string }) => void
}

const EMPTY_WORKSPACES: never[] = []
type MemberEdit = { role?: string; teamIds?: string[] }

/**
 * The one row-detail flow for team role and organisation team access. Each
 * change saves as it is made — the role when it is chosen, a team when its
 * switch is pressed — and a refusal draws the control back to what the
 * server holds; the dialog only closes. Removing, deactivating and handing
 * over ownership keep their confirmations.
 */
export function useMemberDetails({ member, onClose, open, permissions, scope, teamId }:
  MemberDetailsDialogProps) {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const [handoverOpen, setHandoverOpen] = useState(false)
  const roleMutation = useUpdateTeamMemberRole(teamId)
  const organizationRoleMutation = useUpdateOrganizationMemberRole()
  const teamMutation = useUpdateMemberTeamAccess()
  const removeMutation = useRemoveTeamMember(teamId)
  const activationMutation = useSetMemberActivation(teamId)
  const [action, setAction] = useState<'remove' | 'deactivate' | 'reactivate' | null>(null)
  const teamAccess = useMemberTeamAccess(
    member?.uoaSub ?? null,
    open && scope === 'organization' && member !== null,
  )
  const currentRole = (scope === 'team' ? member?.teamRole : member?.orgRole) ?? ''
  const [role, setRole] = useState(currentRole)
  const savedRole = useRef(currentRole)
  const [teamIds, setTeamIds] = useState<string[]>([])
  const savedTeamIds = useRef<string[]>([])
  const initializedTeamAccessKey = useRef<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [failure, setFailure] = useState<{ message: string; patch: MemberEdit } | null>(null)

  const teams = teamAccess.data?.data.items ?? EMPTY_WORKSPACES
  const loadedTeamIds = useMemo(
    () => teams.filter((team) => team.hasAccess).map((team) => team.id),
    [teams],
  )
  const organizationRoleOptions = permissions?.orgRoleOptions
  const roleOptions = useMemo(() => {
    const rawOptions = scope === 'team'
      ? permissions?.teamRoleOptions ?? []
      : organizationRoleOptions ?? []
    // A full member is never turned into a guest (docs/standards/project-guests.md).
    // The return type is spelled out: inferred otherwise, the predicate narrows
    // the kept role to `never` and the options stop being strings.
    return rawOptions.filter((option): boolean => !isUoaGuestRole(option))
  }, [organizationRoleOptions, permissions?.teamRoleOptions, scope])
  const teamAccessKey = open && scope === 'organization' && member
    ? `${member.uoaSub}:${scope}`
    : null
  // Ownership moves through UOA's separate transfer workflow. A member's
  // current owner role is therefore information, never an editable option, and
  // an owner cannot be removed or deactivated from a team roster.
  const { isOwner, canChangeRole, canRemove, canToggleActivation } = memberDetailsCapabilities({
    member,
    permissions,
    roleOptionsLength: roleOptions.filter((option) => option !== role).length,
  })
  const canChangeTeams = !teamAccess.isError && teamAccess.data?.data.permissions.changeTeamAccess === true
  // A membership change waits for its answer; a setting being saved does not hold the dialog open.
  const busy = removeMutation.isPending || activationMutation.isPending

  useEffect(() => {
    if (!teamAccessKey || !teamAccess.isSuccess || initializedTeamAccessKey.current === teamAccessKey) return
    initializedTeamAccessKey.current = teamAccessKey
    savedTeamIds.current = loadedTeamIds
    setTeamIds(loadedTeamIds)
  }, [loadedTeamIds, teamAccess.isSuccess, teamAccessKey])

  // One queue for the dialog: a role and a team list pressed together are sent in turn.
  const autosave = useAutosave<MemberEdit>(async (patch, saved) => {
    if (!member) return
    if (patch.role !== undefined) {
      const mutation = scope === 'team' ? roleMutation : organizationRoleMutation
      await mutation.mutateAsync({ role: patch.role, uoaSub: member.uoaSub })
      savedRole.current = patch.role
      saved('role')
    }
    if (patch.teamIds !== undefined) {
      await teamMutation.mutateAsync({ uoaSub: member.uoaSub, teamIds: patch.teamIds })
      savedTeamIds.current = patch.teamIds
      saved('teamIds')
    }
  }, (patch, caught) => {
    setFailure({ message: formErrorMessage(caught, t('members.details.saveFailed')), patch })
    if (patch.role !== undefined) setRole(savedRole.current)
    if (patch.teamIds !== undefined) setTeamIds(savedTeamIds.current)
  })

  // The selected row is a snapshot from when the dialog opened. Compare
  // against the visible choice so switching back also sends a change.
  const edit = (patch: MemberEdit) => {
    setFailure(null)
    if (patch.role !== undefined) setRole(patch.role)
    if (patch.teamIds !== undefined) setTeamIds(patch.teamIds)
    autosave.save(patch)
  }
  const retry = () => { if (failure) edit(failure.patch) }
  const chooseRole = (next: string) => {
    if (canChangeRole && next !== role && roleOptions.includes(next)) edit({ role: next })
  }

  const toggleTeam = (teamId: string, checked: boolean) => {
    const next = checked ? [...teamIds, teamId] : teamIds.filter((id) => id !== teamId)
    edit({ teamIds: next })
  }

  const name = memberDisplayName(member?.displayName, member?.email) ?? t('members.member')
  const actionLabel = action === 'remove' ? t('members.details.removeFromTeam')
    : action === 'deactivate' ? t('members.details.deactivate') : t('members.details.reactivate')
  const actionTitle = action === 'remove' ? t('members.details.removeTitle', { name })
    : action === 'deactivate' ? t('members.details.deactivateTitle', { name }) : t('members.details.reactivateTitle', { name })
  const changeMembership = async () => {
    if (!member || !action) return
    setError(null)
    try {
      if (action === 'remove') await removeMutation.mutateAsync({ uoaSub: member.uoaSub })
      else await activationMutation.mutateAsync({ uoaSub: member.uoaSub, deactivated: action === 'deactivate' })
      setAction(null)
      onClose()
    } catch (caught) {
      setError(formErrorMessage(caught, t('members.details.actionFailed')))
    }
  }

  return { t, me, handoverOpen, setHandoverOpen, action, setAction, teamAccess, role, teamIds, error, setError,
    saveError: failure?.message, retry, teams, roleOptions, isOwner, canChangeRole, canRemove, canToggleActivation, canChangeTeams, busy,
    autosave, chooseRole, toggleTeam, name, actionLabel, actionTitle, changeMembership }
}

export const MemberDetailsDialog = ({
  member,
  onClose,
  open,
  permissions,
  scope,
  teamId,
  onReadConversations,
}: MemberDetailsDialogProps) => {
  const { t, me, handoverOpen, setHandoverOpen, action, setAction, teamAccess, role, teamIds, error, setError,
    saveError, retry, teams, roleOptions, isOwner, canChangeRole, canRemove, canToggleActivation, canChangeTeams, busy,
    autosave, chooseRole, toggleTeam, name, actionLabel, actionTitle, changeMembership } = useMemberDetails({
      member, onClose, open, permissions, scope, teamId,
    })
  return (
    <>
    <Dialog
      description={canChangeRole && (scope === 'team' || (canChangeTeams && teams.length > 0))
        ? t(scope === 'team' ? 'members.details.teamDescription' : 'members.details.organizationDescription')
        : null}
      dismissDisabled={busy}
      onClose={onClose}
      open={open && member !== null}
      title={name}
    >
      <div className="space-y-4">
        {!isOwner ? (
          <div className="space-y-2">
            <label className="block text-sm font-medium text-[color:var(--tx)]" htmlFor="member-role">
              {t(scope === 'team' ? 'members.details.role' : 'members.details.organizationRole')}
            </label>
            <Select
              disabled={!canChangeRole}
              id="member-role"
              onChange={(event) => chooseRole(event.target.value)}
              value={role}
            >
              {(role && !roleOptions.includes(role) ? [role, ...roleOptions] : roleOptions).map((option) => {
                const roleKey = `members.roles.${option}`
                const label = i18n.exists(roleKey, { ns: 'settings' }) ? t(roleKey) : option
                return <option disabled={!roleOptions.includes(option)} key={option} value={option}>{label}</option>
              })}
            </Select>
            {!canChangeRole ? (
              <p className="text-xs text-[color:var(--tx3)]">
                {t(permissions?.changeMemberRole === true
                  ? 'members.details.noOtherRoles'
                  : 'members.details.rolePermissionDenied')}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-[color:var(--tx3)]">
            {t('members.details.ownsOrganization')}
          </p>
        )}
        {open && scope === 'team' && member?.status === 'ACTIVE' && teamId && teamId === me?.context.teamId
          && me.context.teamInterface !== 'family' && permissions?.addMember === true
          ? <SectionAccessMatrix teamId={teamId} subject={member.uoaSub} key={member.uoaSub} /> : null}
        {scope === 'organization' ? (
          <div className="space-y-3">
            <p className="text-sm font-medium text-[color:var(--tx)]">{t('members.details.teamAccess')}</p>
            <QueryState
              className="py-2"
              emptyLabel={t('members.details.noManagedTeams')}
              errorLabel={t('members.details.teamAccessLoadFailed')}
              isEmpty={teams.length === 0}
              loadingLabel={t('members.details.loadingTeams')}
              query={teamAccess}
            >
            {/* In a team or not: one switch per team, like every other on/off. */}
            {() => <div className="record-list-frame max-h-64 divide-y divide-[color:var(--sep)] overflow-y-auto">
              {teams.map((team) => (
                <div className="px-4 py-2.5" key={team.id}>
                  <SwitchRow
                    checked={teamIds.includes(team.id)}
                    disabled={!canChangeTeams}
                    label={team.name}
                    onChange={(checked) => toggleTeam(team.id, checked)}
                  />
                </div>
              ))}
            </div>}
            </QueryState>
            {!teamAccess.isLoading && !canChangeTeams && teams.length > 0 ? (
              <p className="text-xs text-[color:var(--tx3)]">{t('members.details.teamPermissionDenied')}</p>
            ) : null}
          </div>
        ) : null}

        {scope === 'organization' ? (
          member?.userId ? (
            <LocalInferenceEnablement scope="user" userId={member.userId} />
          ) : (
            <Notice tone="neutral">
              {t('members.details.localOllamaHint')}
            </Notice>
          )
        ) : null}

        {scope === 'team' && onReadConversations && member && member.userId !== me?.user.id
          && !isAdminRole(member.teamRole) && !isAdminRole(member.orgRole) ? (
            <SupervisionPanel
              name={name}
              onReadConversations={() => {
                if (!member.userId) return
                onClose()
                onReadConversations({ userId: member.userId, name })
              }}
              userId={member.userId ?? null}
            />
          ) : null}
        {scope === 'team' && onReadConversations && member && member.userId !== me?.user.id
          && !isAdminRole(member.teamRole) && !isAdminRole(member.orgRole) ? (
            <MemberAgentRulesPanels member={{ userId: member.userId ?? null, name }} />
          ) : null}

        <SaveStatus error={saveError ?? null} onRetry={retry} state={autosave.state} />
        <FormError>{error}</FormError>
        {scope === 'team' && (canRemove || canToggleActivation) ? (
          <div className="flex flex-wrap gap-2">
            {canRemove ? (
              <button className="admin-button admin-button-danger" disabled={busy}
                onClick={() => { setError(null); setAction('remove') }} type="button">
                {t('members.details.removeFromTeam')}
              </button>
            ) : null}
            {canToggleActivation ? (
              <button className="admin-button admin-button-secondary" disabled={busy}
                onClick={() => { setError(null); setAction(member?.status === 'DEACTIVATED' ? 'reactivate' : 'deactivate') }}
                type="button">
                {t(member?.status === 'DEACTIVATED' ? 'members.details.reactivateInOrganization' : 'members.details.deactivateInOrganization')}
              </button>
            ) : null}
          </div>
        ) : null}
        {scope === 'organization' && permissions?.transferOwnership === true
          && member?.status === 'ACTIVE' && member.userId !== me?.user.id ? (
          <button className="admin-button admin-button-secondary" disabled={busy}
            onClick={() => setHandoverOpen(true)} type="button">{t('ownership.action')}</button>
        ) : null}
        <FormActions>
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
            {t('members.details.close')}
          </button>
        </FormActions>
      </div>
    </Dialog>
    <OwnershipTransferDialog blocking memberId={member?.uoaSub ?? ''} name={name}
      onClose={() => setHandoverOpen(false)} onTransferred={onClose} open={open && handoverOpen} />
    <ConfirmDialog
      blocking
      body={<>
        <p>{t(action === 'remove' ? 'members.details.removeBody'
          : action === 'deactivate' ? 'members.details.deactivateBody' : 'members.details.reactivateBody')}</p>
        <FormError>{error}</FormError>
      </>}
      confirmLabel={actionLabel}
      destructive={action !== 'reactivate'}
      onCancel={() => { setAction(null); setError(null) }}
      onConfirm={() => void changeMembership()}
      open={open && action !== null}
      pending={busy}
      title={actionTitle}
    />
    </>
  )
}
