import type { ExecutorT3Target } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import type { T3AuthenticatedCredential } from './credential-access.js'
import { retainedImportSessionAccessWhere } from '../ownership/import-session-access.js'
import { requireT3EnvironmentSourceGrant } from './source-grant.js'
import { T3EnvironmentError } from './errors.js'

/** Resolve every original target against current product/source authority, never the routing thread alone. */
export const consumeT3OperationTargets = async (
  tx: T3CredentialDb, credential: T3AuthenticatedCredential, targets: readonly ExecutorT3Target[],
): Promise<void> => {
  const { admission, actor } = credential
  for (const target of targets) {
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
      scope: { kind: 'thread', threadId: target.id } })
    const row = await tx.executorT3SessionSource.findFirst({ where: {
      executorId: admission.executorId, environmentId: admission.environmentId, threadId: target.id,
      physicalRootKey: grant.physicalRootKey, captureGeneration: grant.captureGeneration,
      session: await retainedImportSessionAccessWhere(tx, actor, grant.grantId),
    }, select: { threadId: true } })
    if (!row) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
}
