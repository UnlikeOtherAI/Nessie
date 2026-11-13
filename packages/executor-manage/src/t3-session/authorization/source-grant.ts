import { T3EnvironmentError } from './errors.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { T3EnvironmentDb } from './human.js'
import { consumeRetainedT3ReadGrant } from '../ownership/import-read-grant.js'
import { resolveRetainedT3ReadGrants } from '../ownership/import-resolution.js'
import type { T3EnvironmentScope } from './admission.js'
import { ExecutorError } from '../../executor-errors.js'

const translateRetainedGrantError = (error: unknown): never => {
  if (error instanceof ExecutorError && error.code === 'SCOPE_ENTITLEMENT_DENIED') {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  if (error instanceof ExecutorError && error.code === 'RETAINED_IMPORT_UNAVAILABLE') {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SOURCE_UNAVAILABLE')
  }
  throw error
}

export const resolveT3EnvironmentReadGrants = async (
  db: T3EnvironmentDb, actor: AuthorizedActionContext,
  input: Parameters<typeof resolveRetainedT3ReadGrants>[2],
) => {
  try { return await resolveRetainedT3ReadGrants(db, actor, input) } catch (error) {
    return translateRetainedGrantError(error)
  }
}

/**
 * Actual 09000 discovery followed by locked consumption, never pairing or historical ownership.
 * These imports are composed only after the parent's retained-owner prerequisite lands.
 */
export const requireT3EnvironmentSourceGrant = async (
  db: T3EnvironmentDb, actor: AuthorizedActionContext,
  input: { executorId: string; environmentId: string; scope: T3EnvironmentScope },
) => {
  const candidates = await resolveT3EnvironmentReadGrants(db, actor, {
    executorId: input.executorId, environmentId: input.environmentId,
    ...(input.scope.kind === 'thread' ? { threadId: input.scope.threadId } : {}),
  })
  const grant = candidates.filter(candidate => input.scope.kind === 'thread'
    || candidate.selection.kind === 'whole_source').sort((a, b) => a.grantId.localeCompare(b.grantId))[0]
  if (!grant) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  let current: Awaited<ReturnType<typeof consumeRetainedT3ReadGrant>>
  try { current = await consumeRetainedT3ReadGrant(db, {
    grantId: grant.grantId, executorId: input.executorId, environmentId: input.environmentId,
    physicalRootKey: grant.physicalRootKey, captureGeneration: grant.captureGeneration,
    ...(input.scope.kind === 'thread' ? { scope: 'exact_thread' as const, threadId: input.scope.threadId }
      : { scope: 'whole_source' as const }),
  }, actor) } catch (error) {
    return translateRetainedGrantError(error)
  }
  const root = await db.executorT3SourceRoot.findUnique({ where: { executorId_physicalRootKey: {
    executorId: input.executorId, physicalRootKey: grant.physicalRootKey,
  } }, select: { environmentId: true, captureGeneration: true, availability: true } })
  if (!root || root.environmentId !== input.environmentId || root.captureGeneration !== grant.captureGeneration) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  if (root.availability !== 'available') throw new T3EnvironmentError('T3_ENVIRONMENT_SOURCE_UNAVAILABLE')
  return { ...current, physicalRootKey: grant.physicalRootKey, captureGeneration: grant.captureGeneration }
}
