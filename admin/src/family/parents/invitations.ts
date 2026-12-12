import { isAdminRole, type TeamInvitationRecord } from '@nessie/schemas'

import type { FamilyMember, FamilyRole } from './useFamilyMembers'

/** Who an invitation will make: a child when it was sent supervised, a parent when it asks for an admin. */
export const invitationRole = (invitation: TeamInvitationRecord): FamilyRole =>
  invitation.supervision ? 'child' : isAdminRole(invitation.teamRole) ? 'parent' : 'grown-up'

/** An invitation nobody has answered or withdrawn yet. */
export const invitationPending = (invitation: TeamInvitationRecord): boolean =>
  (invitation.status ?? 'pending') === 'pending'

/**
 * The family's grown-ups, in it and invited: what the seat notice counts,
 * because a waiting invitation becomes a seat the day it is accepted.
 */
export const grownUpSeats = (members: readonly FamilyMember[], waiting: readonly TeamInvitationRecord[]) => {
  const joined = members.filter((member) => member.role !== 'child').length
  const invited = waiting.filter((invitation) => invitationRole(invitation) !== 'child').length
  return { invited, joined }
}
