import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { endLeasesForRevokedAccess, lockExecutorMutation, nextAuthorizationRevision,
  requireManagedExecutor } from './executor-access-mutations.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { currentExecutorAssignmentPeople, executorAssignmentTargetSubject,
  lockExecutorAssignmentAuthority, prepareExecutorAssignmentActor } from './executor-private-assignment-authority.js'
import type { PreparedExecutorSharingPeople } from './executor-sharing-people.js'

export type PrivateAssignmentMutation = {
  executorId: string
  assignment:
    | { principalKind: 'user'; userId: string; role: 'use' | 'admin' }
    | { principalKind: 'agent'; agentId: string; role: 'use' }
}

export const setPrivateAssignmentInTransaction = async (
  tx: Prisma.TransactionClient,
  actorContext: AuthorizedActionContext,
  input: PrivateAssignmentMutation,
  preparedPeople?: PreparedExecutorSharingPeople,
): Promise<number> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM executors WHERE id = ${input.executorId}::uuid FOR UPDATE`)
  const admins = input.assignment.principalKind === 'user' ? await tx.executorPrivateAssignment.findMany({
    where: { executorId: input.executorId, principalKind: 'user', role: 'admin', invalidatedAt: null },
    select: { userId: true },
  }) : []
  await lockExecutorAssignmentAuthority(tx, actorContext,
    [...admins.flatMap(row => row.userId ? [row.userId] : []),
      ...(input.assignment.principalKind === 'user' ? [input.assignment.userId] : [])])
  const executor = await requireManagedExecutor(tx, actorContext, input.executorId)
  const subject = input.assignment.principalKind === 'user'
    ? await executorAssignmentTargetSubject(tx, actorContext, input.assignment.userId, preparedPeople) : null
  const existing = await tx.executorPrivateAssignment.findFirst({
    where: input.assignment.principalKind === 'user'
      ? { executorId: executor.id, principalKind: 'user', userId: input.assignment.userId }
      : { executorId: executor.id, principalKind: 'agent', agentId: input.assignment.agentId },
  })
  if (
    existing?.principalKind === 'user'
    && existing.invalidatedAt === null
    && existing.role === 'admin'
    && input.assignment.principalKind === 'user'
    && input.assignment.role !== 'admin'
  ) {
    const remainingAdmins = (await currentExecutorAssignmentPeople(tx, actorContext, executor.id, preparedPeople))
      .filter(entry => entry.id !== existing.id && entry.role === 'admin').length
    if (remainingAdmins === 0) {
      throw new ExecutorError(
        EXECUTOR_ERROR_CODES.PRIVATE_FINAL_ADMIN_REQUIRED,
        'A private executor must retain at least one human administrator.',
      )
    }
  }
  if (input.assignment.principalKind === 'user') {
    await tx.executorPrivateAssignment.upsert({
      where: {
        executorId_userId: {
          executorId: executor.id,
          userId: input.assignment.userId,
        },
      },
      create: {
        executorId: executor.id,
        principalKind: 'user',
        userId: input.assignment.userId,
        userUoaSubject: subject, invalidatedAt: null,
        role: input.assignment.role,
      },
      update: { role: input.assignment.role, userUoaSubject: subject, invalidatedAt: null },
    })
  } else {
    await tx.executorPrivateAssignment.upsert({
      where: {
        executorId_agentId: {
          executorId: executor.id,
          agentId: input.assignment.agentId,
        },
      },
      create: {
        executorId: executor.id,
        principalKind: 'agent',
        agentId: input.assignment.agentId,
        role: 'use',
      },
      update: { role: 'use' },
    })
  }
  return nextAuthorizationRevision(tx, executor.id)
}

export const setPrivateAssignment = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: PrivateAssignmentMutation,
  preparedPeople?: PreparedExecutorSharingPeople,
): Promise<number> => {
  const actor = await prepareExecutorAssignmentActor(prisma, actorContext)
  return prisma.$transaction(async (tx) => {
    await lockExecutorMutation(tx, input.executorId)
    return setPrivateAssignmentInTransaction(tx, actor, input, preparedPeople)
  })
}

export type PrivateAssignmentRemoval = {
  executorId: string
  principal: { principalKind: 'user'; userId: string } | { principalKind: 'agent'; agentId: string }
}

export const removePrivateAssignmentInTransaction = async (
  tx: Prisma.TransactionClient,
  actorContext: AuthorizedActionContext,
  input: PrivateAssignmentRemoval,
  preparedPeople?: PreparedExecutorSharingPeople,
): Promise<number> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM executors WHERE id = ${input.executorId}::uuid FOR UPDATE`)
  const admins = input.principal.principalKind === 'user' ? await tx.executorPrivateAssignment.findMany({
    where: { executorId: input.executorId, principalKind: 'user', role: 'admin', invalidatedAt: null },
    select: { userId: true },
  }) : []
  await lockExecutorAssignmentAuthority(tx, actorContext, admins.flatMap(row => row.userId ? [row.userId] : []))
  const executor = await requireManagedExecutor(tx, actorContext, input.executorId)
  const existing = await tx.executorPrivateAssignment.findFirst({
    where: input.principal.principalKind === 'user'
      ? { executorId: executor.id, principalKind: 'user', userId: input.principal.userId }
      : { executorId: executor.id, principalKind: 'agent', agentId: input.principal.agentId },
  })
  if (!existing) return executor.authorizationRevision
  if (existing.principalKind === 'user' && existing.role === 'admin' && existing.invalidatedAt === null) {
    const remainingAdmins = (await currentExecutorAssignmentPeople(tx, actorContext, executor.id, preparedPeople))
      .filter(entry => entry.id !== existing.id && entry.role === 'admin').length
    if (remainingAdmins === 0) {
      throw new ExecutorError(
        EXECUTOR_ERROR_CODES.PRIVATE_FINAL_ADMIN_REQUIRED,
        'A private executor must retain at least one human administrator.',
      )
    }
  }
  if (existing.principalKind === 'agent' && existing.agentId) {
    await tx.executorAgentOperationGrant.deleteMany({
      where: { executorId: executor.id, agentId: existing.agentId },
    })
  }
  await tx.executorPrivateAssignment.delete({ where: { id: existing.id } })
  // Removing a person or an agent from the roster ends the leases it held.
  // Only ever filtered by a principal that is really there: a missing id must
  // not widen the filter to every lease on the machine. The table's shape
  // CHECK makes that row impossible; this does not rely on it.
  const principal = existing.principalKind === 'agent'
    ? existing.agentId && { agentId: existing.agentId }
    : existing.userId && { actorUserId: existing.userId }
  if (principal) await endLeasesForRevokedAccess(tx, actorContext, { executorId: executor.id, ...principal })
  return nextAuthorizationRevision(tx, executor.id)
}

export const removePrivateAssignment = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: PrivateAssignmentRemoval,
  preparedPeople?: PreparedExecutorSharingPeople,
): Promise<number> => {
  const actor = await prepareExecutorAssignmentActor(prisma, actorContext)
  return prisma.$transaction(async (tx) => {
    await lockExecutorMutation(tx, input.executorId)
    return removePrivateAssignmentInTransaction(tx, actor, input, preparedPeople)
  })
}
