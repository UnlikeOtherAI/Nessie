import type { Prisma, PrismaClient } from '@prisma/client'
import { canManageExecutor, resolveExecutorHumanAccess } from './executor-access.js'
import { endStandingPolicyInTransaction } from './executor-standing-policy-lifecycle.js'

/**
 * What the executor page reads of standing machine access, and the End a
 * person presses (docs/standards/ticket-work-machine-access.md → "What the
 * screens show"): the policies whose pool names a machine, for the people who
 * administer it, and ending one — by its author or by an administrator of one
 * of its machines — with `executor.policy.ended` naming them.
 */

type Client = PrismaClient | Prisma.TransactionClient

/** Which of these machines the person administers, by the machine page's own rule. */
export const executorsAdministeredBy = async (
  client: Client,
  input: { executorIds: readonly string[]; organizationId: string; userId: string },
): Promise<Set<string>> => {
  const executors = await client.executor.findMany({
    where: { id: { in: [...input.executorIds] }, organizationId: input.organizationId, removedAt: null },
    select: { id: true, projectId: true, scopeKind: true },
  })
  const administered = new Set<string>()
  for (const executor of executors) {
    const access = await resolveExecutorHumanAccess(client, input.organizationId, input.userId, executor)
    if (canManageExecutor(executor, access)) administered.add(executor.id)
  }
  return administered
}

/** Whether this person may end the policy: its author, or an administrator of one of its machines. */
export const canEndStandingPolicy = async (
  client: Client,
  input: { organizationId: string; policyId: string; userId: string },
): Promise<boolean> => {
  const policy = await client.executorStandingPolicy.findFirst({
    where: { id: input.policyId, organizationId: input.organizationId },
    select: { authorUserId: true, executors: { select: { executorId: true } } },
  })
  if (!policy) return false
  if (policy.authorUserId === input.userId) return true
  const administered = await executorsAdministeredBy(client, {
    executorIds: policy.executors.map((row) => row.executorId),
    organizationId: input.organizationId,
    userId: input.userId,
  })
  return administered.size > 0
}

/**
 * A person's End: the policy ends (`person`), its live records are cancelled
 * and their sessions closed, in one transaction. `not_found` for a policy
 * this person may not end — a stranger learns nothing of it.
 */
export const endStandingPolicyByPerson = async (
  prisma: PrismaClient,
  input: { organizationId: string; policyId: string; requestId?: string; userId: string },
): Promise<'ended' | 'already_ended' | 'not_found'> => prisma.$transaction(async (tx) => {
  if (!await canEndStandingPolicy(tx, input)) return 'not_found'
  const ended = await endStandingPolicyInTransaction(tx, {
    actor: { userId: input.userId, ...(input.requestId ? { requestId: input.requestId } : {}) },
    policyId: input.policyId,
    reason: 'person',
  })
  return ended ? 'ended' : 'already_ended'
})
