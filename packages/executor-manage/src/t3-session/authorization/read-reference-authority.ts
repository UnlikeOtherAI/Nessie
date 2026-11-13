import type { T3OperationSourceAccess } from './operation-source.js'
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
  tx: T3CredentialDb, source: T3OperationSourceAccess, references: T3ReadReferences,
  wholeSource: boolean,
): Promise<void> => {
  const { actor, admissions } = source
  if (!admissions.length || wholeSource && !admissions.some(row => row.scope.kind === 'environment')) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  for (const environmentId of references.environments) {
    if (admissions.some(row => environmentId !== row.environmentId)) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
    }
  }
  const ids = [...references.threads]
  if (ids.some(id => !admissions.some(row => row.scope.kind === 'environment' || row.scope.threadId === id))) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  const current = new Map<string, string | null>()
  for (const admission of admissions) {
    const grant = await requireT3EnvironmentSourceGrant(tx, actor, admission)
    const scope = admission.scope
    const selected = scope.kind === 'environment' ? ids : ids.filter(id => id === scope.threadId)
    if (!selected.length) continue
    const rows = await tx.executorT3SessionSource.findMany({ where: {
      executorId: admission.executorId, environmentId: admission.environmentId,
      physicalRootKey: grant.physicalRootKey, captureGeneration: grant.captureGeneration,
      threadId: { in: selected }, session: await retainedImportSessionAccessWhere(tx, actor, grant.grantId),
    }, select: { threadId: true, projectRef: true } })
    for (const row of rows) current.set(row.threadId, row.projectRef)
  }
  for (const id of ids) {
    if (!current.has(id) || (references.projects.has(id) && current.get(id) !== references.projects.get(id))) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
    }
  }
}
