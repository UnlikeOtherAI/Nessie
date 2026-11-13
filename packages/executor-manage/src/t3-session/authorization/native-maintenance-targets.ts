import type { T3NativeExecutionContext } from './native-execution-context.js'
import type { T3CredentialDb } from './credential-store.js'
import { executionRefused } from './native-execution-crypto.js'
import { Prisma } from '@prisma/client'
import { requireT3EnvironmentSourceGrant } from './source-grant.js'
import { t3EnvironmentOwnerWhere } from '../environments/directory.js'

/** Maintenance of the owner's explicitly granted captured copy, including its
 * tombstones. This grants no transcript read, native alias or session control.
 * Resolve every indexed target; never filter a native list or invent a mapping. */
export const consumeT3CapturedMaintenanceTargets = async (tx: T3CredentialDb, context: T3NativeExecutionContext,
  targets: readonly { readonly threadId: string; readonly projectId: string }[]): Promise<number> => {
  const scope = context.source.admissions[0]
  if (context.source.admissions.length !== 1 || !scope || scope.purpose !== 'command'
    || scope.scope.kind !== 'environment') return executionRefused()
  const owner = await tx.executor.findFirst({ where: { id: context.request.executorId,
    ...await t3EnvironmentOwnerWhere(tx, context.source.actor) }, select: { id: true } })
  if (!owner) return executionRefused()
  const current = await requireT3EnvironmentSourceGrant(tx, context.source.actor, {
    executorId: scope.executorId, environmentId: scope.environmentId, scope: { kind: 'environment' },
  })
  for (const key of ['grantId', 'generation', 'selectionKey', 'physicalRootKey', 'captureGeneration'] as const) {
    if (current[key] !== scope.sourceGrant[key]) return executionRefused()
  }
  for (const target of targets) {
    // Pin each real mapping through signing; neither native IDs nor a previous
    // read may survive a concurrent target retarget/delete in this transaction.
    await tx.$queryRaw(Prisma.sql`SELECT thread_id FROM executor_t3_session_sources
      WHERE executor_id = ${context.request.executorId}::uuid
        AND environment_id = ${context.request.environmentId} AND thread_id = ${target.threadId} FOR SHARE`)
    const row = await tx.executorT3SessionSource.findUnique({ where: { executorId_environmentId_threadId: {
      executorId: context.request.executorId, environmentId: context.request.environmentId, threadId: target.threadId,
    } }, select: { projectRef: true, physicalRootKey: true, captureGeneration: true, sourceState: true,
      session: { select: { importGrantId: true } } } })
    if (!row || row.projectRef !== target.projectId || row.physicalRootKey !== context.binding.sourceRootKey
      || row.captureGeneration !== context.binding.sourceGeneration
      || !['active', 'archived', 'deleted'].includes(row.sourceState)
      || !row.session.importGrantId) return executionRefused()
  }
  return Math.min(current.expiresAt.getTime(), Date.parse(scope.sourceGrant.expiresAt))
}
