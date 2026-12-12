import type { ExecutorT3Result } from '@nessie/schemas/t3-session'
import type { T3OperationAdmission } from './operation-admission.js'
import type { T3OperationSourceAccess } from './operation-source.js'
import type { T3CredentialDb } from './credential-store.js'
import { resolveT3ExecutionGraphTargets } from './native-execution-graph.js'
import { T3ReadReferences } from './read-references.js'
import { consumeT3ReadReferences } from './read-reference-authority.js'
import { executionRefused } from './native-execution-crypto.js'

/** Original launch result includes its full typed projection. Only the actual
 * prospective thread allocated by the held graph bypasses retained catalog
 * membership; every other referenced thread remains subject to current grants.
 */
export const consumeT3LaunchResult = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, source: T3OperationSourceAccess,
  reply: Extract<ExecutorT3Result, { method: 'orchestration.launchThread' }>,
): Promise<void> => {
  const request = admission.request
  if (request.kind !== 'request' || request.method !== 'orchestration.launchThread') return executionRefused()
  const context = await resolveT3ExecutionGraphTargets(tx, source, { ...admission, request })
  const result = reply.result
  if (result.threadId !== context.binding.threadId || result.projection.thread.id !== result.threadId
    || result.projection.thread.projectId !== request.input.projectId) return executionRefused()
  const references = new T3ReadReferences()
  references.thread(reply.sourceThreadId)
  references.projection(result.projection)
  if (!request.input.reuseExistingThread) {
    references.threads.delete(result.threadId)
    references.projects.delete(result.threadId)
  }
  await consumeT3ReadReferences(tx, source, references, true)
}
