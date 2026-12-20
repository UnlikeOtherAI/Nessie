import type { MemberRosterPermissions, TeamMemberRecord } from '@nessie/schemas'

export type MemberDetailsCapabilities = {
  isOwner: boolean
  canChangeRole: boolean
  canRemove: boolean
  canToggleActivation: boolean
}

/**
 * Ownership moves through UnlikeOtherAI's separate transfer workflow, never
 * through the team role dropdown or team removal. A member whose team or
 * organisation role is `owner` therefore cannot have their role edited, be
 * removed from the team, or be deactivated from this dialog.
 */
export const memberDetailsCapabilities = (input: {
  member: Pick<TeamMemberRecord, 'orgRole' | 'status' | 'teamRole'> | null
  permissions: MemberRosterPermissions | undefined
  roleOptionsLength: number
}): MemberDetailsCapabilities => {
  const { member, permissions, roleOptionsLength } = input
  const isOwner = member?.teamRole === 'owner' || member?.orgRole === 'owner'
  return {
    isOwner,
    canChangeRole: permissions?.changeMemberRole === true && !isOwner && roleOptionsLength > 0,
    canRemove: permissions?.removeMember === true && !isOwner,
    canToggleActivation: !isOwner
      && (member?.status === 'DEACTIVATED' ? permissions?.reactivateMember : permissions?.deactivateMember) === true,
  }
}
