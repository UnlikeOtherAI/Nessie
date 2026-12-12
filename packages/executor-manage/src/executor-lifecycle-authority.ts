import type { Prisma } from '@prisma/client'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { requireHumanActor } from './executor-access.js'
import { requireManagedExecutor } from './executor-access-mutations.js'
import { executorHumanOrganizationRole } from './executor-human-authority.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import type { ExecutorLifecycleAction } from './executor-lifecycle.js'

/** Ending a pairing never grants access to its private data or transfers ownership. */
export const endsExecutorPairing = (action: ExecutorLifecycleAction): action is 'revoke' | 'remove' =>
  action === 'revoke' || action === 'remove'

/** Shared by prepare, confirm and mutation, under the executor and actor-reference locks. */
export const requireExecutorLifecycleAuthority = async (
  tx: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  input: { executorId: string; action: ExecutorLifecycleAction },
): ReturnType<typeof requireManagedExecutor> => {
  const userId = requireHumanActor(actor)
  if (userId && endsExecutorPairing(input.action)) {
    const executor = await tx.executor.findFirst({ where: {
      id: input.executorId, organizationId: actor.tenant.organizationId, removedAt: null,
      AND: [await executorInSelectedTeamWhere(tx, actor.tenant)],
    }, select: { id: true, organizationId: true, projectId: true, scopeKind: true, authorizationRevision: true } })
    if (executor && isAdminRole(await executorHumanOrganizationRole(tx, executor.organizationId, userId, actor))) {
      return executor
    }
  }
  // Private administrators and ordinary lifecycle actions retain the same
  // current subject-bound product grants. An organization role cannot pause,
  // resume or drain somebody else's private machine.
  return requireManagedExecutor(tx, actor, input.executorId)
}
