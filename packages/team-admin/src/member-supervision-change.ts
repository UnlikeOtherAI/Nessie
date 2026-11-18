import type { Prisma } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { MemberSupervisionEntry, SupervisionAgeBand } from '@nessie/schemas'

import {
  readMemberSupervision,
  removeFromProtectedProjectsInTransaction,
  writeMemberSupervision,
  type MemberSupervisionTarget,
} from './member-supervision.js'
import { endStandingPoliciesForAuthorInTransaction } from './standing-policy-fences.js'

/**
 * Marking or unmarking a member, written and audited in one transaction
 * (docs/standards/member-supervision.md → "The mark"). The one change: the
 * People doorway's switch calls it, and so does a supervised invitation when
 * the person it invited joins (`supervised-invitations.ts`), so a mark that
 * arrives by invitation is indistinguishable from one made by hand except for
 * the invitation id its audit row names. A mark also takes the member out of
 * every protected (admin-only) project of the team, in the same transaction,
 * and ends any machine access they gave those projects' triggers, as a
 * removal does; the audit row names the projects they left. The caller has
 * already decided who may make the change; a failed audit rolls the change
 * back.
 */

export type SupervisionChangeAuthor = {
  /** The admin the change is made in the name of. */
  userId: string
  requestId: string
  ipAddress?: string | null
  userAgent?: string | null
}

export const changeMemberSupervisionInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    target: MemberSupervisionTarget
    supervised: boolean
    ageBand: SupervisionAgeBand | null
    author: SupervisionChangeAuthor
    /** The invitation that asked for the mark, when it arrived that way. */
    invitationId?: string
  },
): Promise<MemberSupervisionEntry | null> => {
  const ageBand = input.supervised ? input.ageBand : null
  const previous = await readMemberSupervision(tx, input.target)
  const written = await writeMemberSupervision(tx, {
    ...input.target, supervised: input.supervised, ageBand, updatedByUserId: input.author.userId,
  })
  const leftProjectIds = input.supervised ? await removeFromProtectedProjectsInTransaction(tx, input.target) : []
  if (leftProjectIds.length > 0) {
    await endStandingPoliciesForAuthorInTransaction(tx, {
      actor: { requestId: input.author.requestId, userId: input.author.userId },
      organizationId: input.target.organizationId, userId: input.target.userId,
    })
  }
  await writeAuditEntryInTransaction(tx, {
    organizationId: input.target.organizationId,
    teamId: input.target.teamId,
    actorType: 'user',
    actorId: input.author.userId,
    action: input.supervised ? 'member.supervision.marked' : 'member.supervision.unmarked',
    resourceType: 'member_supervision',
    resourceId: input.target.userId,
    outcome: 'success',
    metadata: {
      ageBand,
      previous: { supervised: previous !== null, ageBand: previous?.ageBand ?? null },
      ...(input.supervised ? { removedFromProtectedProjectIds: leftProjectIds } : {}),
      ...(input.invitationId ? { invitationId: input.invitationId } : {}),
    },
    requestId: input.author.requestId,
    ipAddress: input.author.ipAddress ?? null,
    userAgent: input.author.userAgent ?? null,
  })
  return written
}
