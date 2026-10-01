import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, readCurrentTeamDescriptor, readCurrentTeamDirectory } from '@nessie/runtime'
import { z } from 'zod'

import { TeamInvitationAlertMetadataSchema, type TeamInvitationAlertMetadata } from '../contracts/alerts.js'
import { readUoaTeamDirectory } from './uoa-directory-cache.js'
import { refreshStaleUoaTeamDirectory } from './uoa-directory-refresh.js'

const invitationReferences = z.object({
  inviteId: z.string().min(1), organizationId: z.string().min(1), teamId: z.string().min(1),
})

export type CurrentAlertDisplay = {
  humanNames: Map<string, string>
  teamName: string | null
  invitations: Map<string, TeamInvitationAlertMetadata>
}

/** Product alert references are displayed with live identity; no profile relation is selected. */
export const loadCurrentAlertDisplay = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; humanIds: string[]; teamLabelNeeded: boolean;
    invitationsNeeded: boolean },
): Promise<CurrentAlertDisplay> => {
  const original = await freshTeamAuthority()
  if (original.scope.principalKind !== 'user' || original.scope.principalId !== input.userId
    || original.scope.organizationId !== input.organizationId) {
    throw new TeamScopeError('The original alert recipient is required.')
  }
  const members = input.humanIds.length ? await readCurrentTeamDirectory() : []
  const descriptor = input.teamLabelNeeded ? await readCurrentTeamDescriptor() : null
  if (input.invitationsNeeded && original.uoaIdentity) {
    await refreshStaleUoaTeamDirectory(prisma, { organizationId: input.organizationId,
      userId: input.userId, identity: original.uoaIdentity })
  }
  await freshTeamAuthority()
  const invitations = new Map<string, TeamInvitationAlertMetadata>()
  if (original.uoaIdentity) {
    for (const invite of readUoaTeamDirectory(input.userId)?.pendingInvites ?? []) {
      const metadata = TeamInvitationAlertMetadataSchema.parse(invite)
      invitations.set(invite.inviteId, metadata)
    }
  }
  const requested = new Set(input.humanIds)
  return { humanNames: new Map(members.filter((member) => requested.has(member.userId))
    .map((member) => [member.userId, member.displayName])), teamName: descriptor?.name ?? null, invitations }
}

/** A stale or foreign reference cannot acquire display details from another invitation. */
export const currentInvitationMetadata = (
  stored: unknown, display: CurrentAlertDisplay,
): TeamInvitationAlertMetadata | null => {
  const references = invitationReferences.safeParse(stored)
  if (!references.success) return null
  const invite = display.invitations.get(references.data.inviteId)
  return invite?.organizationId === references.data.organizationId && invite.teamId === references.data.teamId
    ? invite : null
}
