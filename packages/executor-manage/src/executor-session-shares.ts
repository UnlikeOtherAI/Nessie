import type { PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { requireHostSession, sessionNotFound, type HostSessionId } from './executor-session-access.js'
import { lockExecutorMutation } from './executor-access-mutations.js'
import { readExecutorSharingPeople, type PreparedExecutorSharingPeople } from './executor-sharing-people.js'
import { executorAssignmentTargetSubject, lockExecutorAssignmentAuthority,
  prepareExecutorAssignmentActor } from './executor-private-assignment-authority.js'
import { executorPrivateSessionOwnerScope } from './executor-private-session-owner.js'

export const listExecutorSessionShares = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: HostSessionId,
) => {
  await requireHostSession(prisma, actor, input, true)
  if (actor.actionContext.uoaIdentity) {
    return (await prisma.executorHostSessionShare.findMany({
      where: { ...input, invalidatedAt: null }, select: { userId: true }, orderBy: { createdAt: 'asc' },
    })).map(({ userId }) => ({ userId, displayName: null, email: '' }))
  }
  return (await prisma.executorHostSessionShare.findMany({
    where: { ...input, user: { uoaSub: null } },
    include: { user: { select: { id: true, displayName: true, email: true } } },
    orderBy: { createdAt: 'asc' },
  })).map(({ user }) => ({ userId: user.id, displayName: user.displayName, email: user.email ?? '' }))
}

/** An output-only grant to a current person in the selected team. */
export const changeExecutorSessionShare = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: HostSessionId,
  change: { email: string } | { userId: string } | { removeUserId: string },
  preparedPeople?: PreparedExecutorSharingPeople,
) => {
  actor = await prepareExecutorAssignmentActor(prisma, actor)
  return prisma.$transaction(async (tx) => {
    await lockExecutorMutation(tx, input.executorId)
    await lockExecutorAssignmentAuthority(tx, actor,
      'userId' in change ? [change.userId] : 'removeUserId' in change ? [change.removeUserId] : [])
    await requireHostSession(tx, actor, input, true)
    const original = await executorPrivateSessionOwnerScope(tx, actor, input.executorId, 'read')
    if (!original) throw sessionNotFound()
    let userId: string
    if (!('removeUserId' in change)) {
      if (actor.actionContext.uoaIdentity) {
        const people = readExecutorSharingPeople(preparedPeople, actor)
        if (!('userId' in change) || !people.some(person => person.userId === change.userId)) throw sessionNotFound()
        userId = change.userId
      } else {
        if (!('email' in change)) throw sessionNotFound()
        const member = await tx.organizationMember.findFirst({
          where: { organizationId: actor.tenant.organizationId, deactivatedAt: null,
            user: { uoaSub: null, email: { equals: change.email.trim(), mode: 'insensitive' } } },
          select: { userId: true },
        })
        if (!member) throw sessionNotFound()
        userId = member.userId
      }
      if (userId === actor.actor.actorId) return
      const targetSubject = actor.actionContext.uoaIdentity
        ? await executorAssignmentTargetSubject(tx, actor, userId, preparedPeople) : null
      const provenance = actor.actionContext.uoaIdentity
        ? { grantedByUserId: actor.actor.actorId, teamId: actor.tenant.teamId!, userUoaSubject: targetSubject,
            grantedByUoaSubject: original.subject, originalOwnerGeneration: original.generationId,
            invalidatedAt: null } : {}
      await tx.executorHostSessionShare.upsert({
        where: { executorId_sessionId_userId: { ...input, userId } },
        create: { ...input, userId, ...provenance }, update: provenance,
      })
    } else {
      userId = change.removeUserId
      await tx.executorHostSessionShare.deleteMany({ where: { ...input, userId } })
    }
    await writeAuditEntryInTransaction(tx, {
      action: 'removeUserId' in change ? 'executor.session.share_revoked' : 'executor.session.shared',
      actorId: actor.actor.actorId, actorType: 'user', organizationId: actor.tenant.organizationId,
      metadata: { executorId: input.executorId, userId }, outcome: 'success',
      requestId: actor.actionContext.requestId, resourceId: input.sessionId, resourceType: 'executor_host_session',
    })
  })
}
