import {
  BoardResearchInputAuthoritySchema, LocalInferenceAttemptRequestSchema, LocalInferenceResultSchema,
    sameExecutorInferenceSource,
} from '@nessie/schemas'
import { openLocalInferenceAttempt, type InferenceResult } from '@nessie/runtime'
import { LocalInferenceDispatchError } from './local-inference-dispatch-error.js'
import { resolveLocalInferenceReceiptBinding, type RunLocalInferenceBinding } from './local-inference-binding.js'
import { authorizeLocalInferenceRecipient } from './local-inference-recipient.js'
import type { ExecutionDependencies, RunContext } from './types.js'

export const decodeReceipt = (
  keyRing: NonNullable<ExecutionDependencies['atRestEncryptionKeyRing']>,
  binding: RunLocalInferenceBinding, invocationId: string, encryptedResult: Uint8Array,
): InferenceResult => {
  const result = LocalInferenceResultSchema.parse(openLocalInferenceAttempt(keyRing, encryptedResult))
  if (result.remoteHost !== null || result.remoteModel !== null || result.modelDigest !== binding.manifestDigest
    || !sameExecutorInferenceSource(result.inferenceSource, binding.personalInference?.inferenceSource)) {
    throw new LocalInferenceDispatchError('The local host reported an unpinned model.')
  }
  if (result.finishReason === 'error') {
    throw new LocalInferenceDispatchError('The local inference host reported an error.')
  }
  return {
    finishReason: result.finishReason,
    invocations: [{
      // The host's own model time; transport and queueing are the stage record's.
      invocationId, latencyMs: result.generationMs ?? 0, model: binding.modelName, operationType: 'chat',
      provider: binding.personalInference ? 'executor/chatgpt' : 'openai-compatible', requestId: invocationId,
      ...(binding.personalInference ? { metadata: { billingSource: 'personal_plan',
        inferenceSource: binding.personalInference.inferenceSource } } : {}),
      usage: {
        ...(result.usage.inputTokens === null ? {} : { inputTokens: result.usage.inputTokens }),
        ...(result.usage.outputTokens === null ? {} : { outputTokens: result.usage.outputTokens }),
      },
    }],
    model: binding.modelName, outputText: result.content ?? '',
    provider: binding.personalInference ? 'executor/chatgpt' : 'openai-compatible',
    ...(result.reasoning ? { reasoningText: result.reasoning } : {}),
    ...(result.responsesContinuation ? { responsesContinuation: result.responsesContinuation } : {}),
    requestId: invocationId,
    ...(result.generationMs === undefined ? {} : { metadata: { generationMs: result.generationMs } }),
    toolCalls: result.toolCalls,
  }
}

/** Recovery never creates a request, re-pins a host or relaxes recipient authority. */
export const recoverCompletedLocalInferenceResult = async (input: {
  binding: RunLocalInferenceBinding; deps: ExecutionDependencies; context: RunContext;
}): Promise<InferenceResult | null> => {
  const keyRing = input.deps.atRestEncryptionKeyRing
  if (!keyRing) return null
  const current = await resolveLocalInferenceReceiptBinding(input.deps, input.context)
  if (current.kind !== 'local' || current.binding.bindingId !== input.binding.bindingId
    || current.binding.hostId !== input.binding.hostId || current.binding.revision !== input.binding.revision
    || current.binding.manifestDigest !== input.binding.manifestDigest
    || current.binding.modelName !== input.binding.modelName || current.binding.numCtx !== input.binding.numCtx
    || !(await authorizeLocalInferenceRecipient(input.deps, input.context)).allowed) return null
  const attempts = await input.deps.prisma.localInferenceAttempt.findMany({
    where: { runId: input.context.run.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 33,
  })
  if (attempts.length === 0 || attempts.length > 32) return null
  let final: InferenceResult | null = null
  for (const attempt of attempts) {
    if (final || attempt.state !== 'completed' || !attempt.encryptedRequest || !attempt.encryptedResult) return null
    const request = LocalInferenceAttemptRequestSchema.parse(openLocalInferenceAttempt(
      keyRing, attempt.encryptedRequest,
    ))
    if (request.runId !== input.context.run.id || request.bindingId !== input.binding.bindingId
      || request.hostId !== input.binding.hostId || request.hostEpoch !== input.binding.hostEpoch
      || request.bindingRevision !== input.binding.revision || request.modelDigest !== input.binding.manifestDigest
      || request.modelName !== input.binding.modelName || request.numCtx !== input.binding.numCtx) return null
    await current.binding.assertOutputAuthority?.(
      BoardResearchInputAuthoritySchema.parse(attempt.boardResearchInputAuthority))
    const result = decodeReceipt(keyRing, input.binding, attempt.invocationId, attempt.encryptedResult)
    if (result.toolCalls.length === 0) final = result
  }
  return final
}
