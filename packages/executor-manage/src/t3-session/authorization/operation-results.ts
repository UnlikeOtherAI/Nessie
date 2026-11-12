import {
  ExecutorT3Result, ExecutorT3HttpReply, requireExecutorT3Correlation, requireExecutorT3HttpCorrelation,
  type ExecutorT3Error, type ExecutorT3HttpFailure,
} from '@nessie/schemas/t3-session'
import * as Schema from 'effect/Schema'
import type { T3CredentialDb } from './credential-store.js'
import { consumeT3OperationAdmission, consumeT3OperationSource,
  type T3OperationAdmission } from './operation-admission.js'
import { T3EnvironmentError } from './errors.js'
import { t3ReadResultPolicy } from './read-result-policy.js'
import { consumeT3ReadReferences } from './read-reference-authority.js'
import { consumeT3LaunchResult } from './launch-result-policy.js'

export type T3OperationReply = ExecutorT3Result | ExecutorT3Error | ExecutorT3HttpReply | ExecutorT3HttpFailure
const rpcCodec = Schema.toCodecJson(ExecutorT3Result)
const httpCodec = Schema.toCodecJson(ExecutorT3HttpReply)

/**
 * Only the canonical signed broker calls this. Current source grants constrain
 * the original response graph; a request/routing DTO cannot attest its contents.
 */
export const projectT3OperationResult = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, reply: T3OperationReply,
): Promise<T3OperationReply> => {
  const source = await consumeT3OperationSource(tx, admission)
  if (reply.kind === 'error' || reply.kind === 'http-error') {
    // Unclassified original defects may contain paths or foreign identities.
    throw new T3EnvironmentError('T3_ENVIRONMENT_RESULT_AUTHORITY_UNBOUND')
  }
  if (admission.request.kind === 'request' && reply.kind !== 'http-result') {
    requireExecutorT3Correlation(admission.request, reply)
  } else if (admission.request.kind === 'http-request' && reply.kind === 'http-result') {
    requireExecutorT3HttpCorrelation(admission.request, reply)
  } else throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  if (reply.sourceRevision !== admission.request.sourceRevision
    || reply.sourceThreadId !== admission.request.sourceThreadId) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
  let candidate = reply
  if (reply.kind === 'result' && reply.method === 'orchestration.getThreadTitles') {
    const granted = new Set(admission.targets.filter(target => target.kind === 'thread').map(target => target.id))
    const result: Record<string, string> = Object.create(null)
    for (const [threadId, title] of Object.entries(reply.result)) if (granted.has(threadId)) result[threadId] = title
    candidate = { ...reply, result }
  }
  // Original codecs retain ID tables, date objects and compact turn-item representations.
  // No extra transport/body properties or source-authored HTTP headers survive.
  const projected = candidate.kind === 'http-result'
    ? Schema.decodeUnknownSync(httpCodec)(Schema.encodeSync(httpCodec)({ ...candidate, headers: {} }))
    : Schema.decodeUnknownSync(rpcCodec)(Schema.encodeSync(rpcCodec)(candidate))
  if (projected.kind === 'result' && projected.method === 'orchestration.launchThread') {
    await consumeT3LaunchResult(tx, admission, source, projected)
  } else {
    const policy = t3ReadResultPolicy(admission.request, projected)
    await consumeT3ReadReferences(tx, source, policy.references, policy.wholeSource)
  }
  await consumeT3OperationAdmission(tx, admission)
  return projected
}
