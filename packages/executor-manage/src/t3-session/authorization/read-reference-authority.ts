import type { T3AuthenticatedCredential } from './credential-access.js'
import type { T3CredentialDb } from './credential-store.js'
import type { T3ReadReferences } from './read-references.js'
import { T3EnvironmentError } from './errors.js'
import { requireT3EnvironmentSourceGrant } from './source-grant.js'
import { retainedImportSessionAccessWhere } from '../ownership/import-session-access.js'

/** The broker supplies a correlated, signed source reply. Reconsume its current
 * source selection and every referenced original thread before releasing bytes.
 * A projectRef check is read metadata consistency, never workspace authority.
 */
export const consumeT3ReadReferences = async (
  tx: T3CredentialDb, credential: T3AuthenticatedCredential, references: T3ReadReferences,
  wholeSource: boolean,
): Promise<void> => {
  const { admission, actor } = credential
  if (wholeSource && admission.scope.kind !== 'environment') {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  for (const environmentId of references.environments) {
    if (environmentId !== admission.environmentId) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const ids = [...references.threads]
  if (admission.scope.kind === 'thread') {
    const threadId = admission.scope.threadId
    if (ids.some(id => id !== threadId)) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const grant = await requireT3EnvironmentSourceGrant(tx, actor, admission)
  if (ids.length === 0) return
  const rows = await tx.executorT3SessionSource.findMany({ where: {
    executorId: admission.executorId, environmentId: admission.environmentId,
    physicalRootKey: grant.physicalRootKey, captureGeneration: grant.captureGeneration,
    threadId: { in: ids }, session: await retainedImportSessionAccessWhere(tx, actor, grant.grantId),
  }, select: { threadId: true, projectRef: true } })
  const current = new Map(rows.map(row => [row.threadId, row.projectRef]))
  for (const id of ids) {
    if (!current.has(id) || (references.projects.has(id) && current.get(id) !== references.projects.get(id))) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
    }
  }
}
