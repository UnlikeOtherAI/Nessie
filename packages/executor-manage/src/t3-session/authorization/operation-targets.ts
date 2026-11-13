import type { ExecutorT3Target } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import type { T3OperationSourceAccess } from './operation-source.js'
import { retainedImportSessionAccessWhere } from '../ownership/import-session-access.js'
import { requireT3EnvironmentSourceGrant } from './source-grant.js'
import { T3EnvironmentError } from './errors.js'

/** Resolve every original target against current product/source authority, never the routing thread alone. */
export const consumeT3OperationTargets = async (
  tx: T3CredentialDb, source: T3OperationSourceAccess, targets: readonly ExecutorT3Target[],
): Promise<void> => {
  const { actor } = source
  for (const target of targets) {
    const admission = source.admissions.find(row => row.scope.kind === 'environment'
      || target.kind === 'thread' && row.scope.threadId === target.id)
    if (!admission) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
    if (target.environmentId && target.environmentId !== admission.environmentId) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
    }
    if (target.kind === 'environment') {
      if (target.id !== admission.environmentId || admission.scope.kind !== 'environment') {
        throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
      }
      await requireT3EnvironmentSourceGrant(tx, actor, { ...admission, scope: { kind: 'environment' } })
      continue
    }
    if (target.kind !== 'thread' || target.scope !== 'existing') {
      // Catalog projectRef, path strings, provider refs and native aliases are not resource grants.
      throw new T3EnvironmentError('T3_ENVIRONMENT_TARGET_AUTHORITY_UNBOUND')
    }
    if (admission.scope.kind === 'thread' && target.id !== admission.scope.threadId) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
    }
    const grant = await requireT3EnvironmentSourceGrant(tx, actor, { ...admission,
      // Whole-source family reads already consumed the capture read lease.
      // Keep that exact grant/selection instead of independently choosing a
      // different exact-thread grant and joining unrelated source generations.
      scope: admission.scope })
    const row = await tx.executorT3SessionSource.findFirst({ where: {
      executorId: admission.executorId, environmentId: admission.environmentId, threadId: target.id,
      physicalRootKey: grant.physicalRootKey, captureGeneration: grant.captureGeneration,
      session: await retainedImportSessionAccessWhere(tx, actor, grant.grantId),
    }, select: { threadId: true } })
    if (!row) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
}
