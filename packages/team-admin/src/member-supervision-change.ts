import type { Prisma } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { MemberSupervisionEntry, SupervisionAgeBand } from '@nessie/schemas'

import { readMemberSupervision, writeMemberSupervision, type MemberSupervisionTarget } from './member-supervision.js'

/**
 * Marking or unmarking a member, written and audited in one transaction
 * (docs/standards/member-supervision.md → "The mark"). The one change: the
 * People doorway's switch calls it, and so does a supervised invitation when
 * the person it invited joins (`supervised-invitations.ts`), so a mark that
 * arrives by invitation is indistinguishable from one made by hand except for
 * the invitation id its audit row names. The caller has already decided who
 * may make the change; a failed audit rolls the change back.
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
      ...(input.invitationId ? { invitationId: input.invitationId } : {}),
    },
    requestId: input.author.requestId,
    ipAddress: input.author.ipAddress ?? null,
    userAgent: input.author.userAgent ?? null,
  })
  return written
}
