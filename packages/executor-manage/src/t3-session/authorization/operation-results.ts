import {
  ExecutorT3Result, requireExecutorT3Correlation, type ExecutorT3Error,
  type ExecutorT3HttpReply, type ExecutorT3HttpFailure,
} from '@nessie/schemas/t3-session'
import * as Schema from 'effect/Schema'
import type { T3CredentialDb } from './credential-store.js'
import { consumeT3OperationAdmission, type T3OperationAdmission } from './operation-admission.js'
import { T3EnvironmentError } from './errors.js'

export type T3OperationReply = ExecutorT3Result | ExecutorT3Error | ExecutorT3HttpReply | ExecutorT3HttpFailure

/**
 * Each supported reply uses its original typed structure and a complete identity policy.
 * Unknown result owners fail closed; a generic field-name walker is not a resource policy.
 */
export const projectT3OperationResult = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, reply: T3OperationReply,
): Promise<T3OperationReply> => {
  await consumeT3OperationAdmission(tx, admission)
  if (admission.request.kind === 'request' && admission.request.method === 'orchestration.getThreadTitles'
    && reply.kind === 'result' && reply.method === 'orchestration.getThreadTitles') {
    requireExecutorT3Correlation(admission.request, reply)
    const granted = new Set(admission.targets.filter(target => target.kind === 'thread').map(target => target.id))
    const result: Record<string, string> = Object.create(null)
    for (const [threadId, title] of Object.entries(reply.result)) {
      if (granted.has(threadId)) result[threadId] = title
    }
    // Codec round-trip removes extraneous transport properties and preserves the original union.
    const codec = Schema.toCodecJson(ExecutorT3Result)
    const projected = Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)({ ...reply, result }))
    await consumeT3OperationAdmission(tx, admission)
    return projected
  }
  // Thread snapshots, search, family, HTTP and stream results need their original owner-specific projection.
  // This includes original error payloads, which may also contain paths or referenced identities.
  throw new T3EnvironmentError('T3_ENVIRONMENT_RESULT_AUTHORITY_UNBOUND')
}
