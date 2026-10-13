import { createHash } from 'node:crypto'

import {
  assertLocalInferenceSerializedSize,
  LOCAL_INFERENCE_MAX_REQUEST_BYTES,
  LocalInferenceAttemptRequestSchema,
  LocalInferenceResultSchema,
  type LocalInferenceAttemptRequest,
  type LocalInferenceReasoningEffort,
  type AgentFailureNoticeKey,
} from '@nessie/schemas'
import {
  inspectLocalInferenceAttemptLifecycle, lockLocalInferenceRun, notifyLocalInferenceAttempt, openLocalInferenceAttempt,
  sealLocalInferenceAttempt, type InferenceResult, type ToolSchemaDescriptor,
} from '@nessie/runtime'

import {
  resolveLocalInferenceReceiptBinding, resolveRunLocalInferenceBinding, type RunLocalInferenceBinding,
} from './local-inference-binding.js'
import { openProvenancedProviderInput, type ProviderInputFinalization } from './provenanced-provider-input.js'
import { authorizeLocalInferenceRecipient } from './local-inference-recipient.js'
import { watchLocalInferenceAttempt, type LocalInferenceAttemptWatch } from './local-inference-attempt-watch.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { RunDrainedError } from '../loop-resume.js'
import { WorkIdleError } from '../work-idle.js'

/** Closed host failures map to stable keys, never provider prose. */
const HOST_FAILURE_NOTICES: Readonly<Record<string, { notice: AgentFailureNoticeKey; retryable: boolean }>> = {
  endpoint_unavailable: { retryable: true, notice: 'local_endpoint_unavailable' },
  endpoint_protocol_error: { retryable: false, notice: 'local_endpoint_protocol' },
  endpoint_response_too_large: { retryable: false, notice: 'local_response_too_large' },
  endpoint_model_changed: { retryable: false, notice: 'local_configuration' },
  endpoint_configuration_missing: { retryable: false, notice: 'local_configuration' },
  endpoint_configuration_invalid: { retryable: false, notice: 'local_configuration' },
  endpoint_context_exceeds_served: { retryable: false, notice: 'local_configuration' },
  model_missing: { retryable: false, notice: 'local_configuration' },
  context_too_large: { retryable: false, notice: 'local_context_overflow' },
  unsupported_capability: { retryable: false, notice: 'local_configuration' },
  local_inference_delivery_failed: { retryable: true, notice: 'local_inference' },
  local_inference_receipt_failed: { retryable: true, notice: 'local_inference' },
  local_inference_host_failed: { retryable: true, notice: 'local_inference' },
}

/**
 * A local-lane failure the person can act on: `notice` is the stable key rendered
 * in the conversation, `retryable` whether another immediate attempt could
 * reasonably succeed (a server that was restarting) or only repeat the refusal.
 */
export class LocalInferenceDispatchError extends Error {
  override readonly name = 'LocalInferenceDispatchError'
  readonly notice: AgentFailureNoticeKey
  readonly retryable: boolean

  constructor(message: string, options: {
    notice?: AgentFailureNoticeKey; retryable?: boolean;
  } = {}) {
    super(message)
    const known = HOST_FAILURE_NOTICES[message]
    this.notice = options.notice ?? known?.notice ?? 'local_inference'
    this.retryable = options.retryable ?? known?.retryable ?? false
  }
}

/** How long a computer has to take a request up: past it nobody is there, which is not slowness. */
export const LOCAL_PICKUP_DEADLINE_MS = 5 * 60_000

/**
 * The deadline signed into an attempt. The host and the API both enforce it
 * and the protocol has no way to extend it, so it is no longer a generation
 * limit, only a backstop no working model meets: the worker ends an attempt
 * itself, at pickup or at the idle limit (`WORK_IDLE_LIMIT_MS`).
 */
export const LOCAL_ATTEMPT_BACKSTOP_MS = 24 * 60 * 60_000

/** Capacity reservation is not acceptance; a delivery lease is not the model's deadline. */
export const localInferenceExpiryError = (attempt: {
  acceptedAt: Date | null; deadlineAt: Date; leaseExpiresAt: Date | null;
  terminalAt: Date | null; failureReason: string | null;
} | null): LocalInferenceDispatchError => {
  // Older rows labelled both expiry causes deadline_exceeded. Their recorded
  // terminal time still proves when only the delivery lease had expired.
  const leaseExpired = attempt?.failureReason === 'lease_expired' || Boolean(attempt?.terminalAt
    && attempt.leaseExpiresAt && attempt.leaseExpiresAt <= attempt.terminalAt
    && attempt.terminalAt < attempt.deadlineAt)
  const accepted = Boolean(attempt?.acceptedAt)
  const notice: AgentFailureNoticeKey = leaseExpired
    ? accepted ? 'local_connection_lost' : 'local_receipt_missing'
    : accepted ? 'local_generation_deadline' : 'local_pickup_deadline'
  return new LocalInferenceDispatchError('The local inference attempt timed out.', { notice })
}

const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

const digest = (value: unknown): string => createHash('sha256').update(canonicalJson(value)).digest('hex')

const uuidFromDigest = (value: string): string => (
  `${value.slice(0, 8)}-${value.slice(8, 12)}-4${value.slice(13, 16)}-8${value.slice(17, 20)}-${value.slice(20, 32)}`
)

/** Lease timing and the current worker claim fence cannot identify a model call. */
export const localInferenceRequestDigest = (input: Record<string, unknown>): string => {
  const logicalRequest = { ...input }
  delete logicalRequest.deadlineAt
  delete logicalRequest.runFence
  return digest(logicalRequest)
}

export const localInferenceInvocationId = (input: Record<string, unknown>): string => {
  const requestDigest = localInferenceRequestDigest(input)
  return uuidFromDigest(digest({ requestDigest, type: 'invocation' }))
}

export const localInferenceFrameEvent = (
  event: unknown,
): { error?: string; reasoning?: string; text?: string } => {
  const parsed = event !== null && typeof event === 'object' && !Array.isArray(event)
    ? event as Record<string, unknown>
    : null
  // A delta may be empty: the host always sends the stream's final frame,
  // with whatever text is left, so a watcher learns where the stream ended
  // (executor local-inference-frames.ts). An empty one is a no-op here, not an
  // invalid frame; rejecting it failed every local run the moment it finished.
  const isText = parsed?.type === 'output_text.delta' && typeof parsed.text === 'string'
  // The host's own thinking frames, in the same vocabulary every cloud
  // connector emits, so the thought log needs no local special case.
  const isReasoning = parsed?.type === 'reasoning_text.delta' && typeof parsed.text === 'string'
  const error = parsed?.type === 'response.error' && typeof parsed.message === 'string'
    && parsed.message.length > 0 && parsed.message.length <= 200
    ? parsed.message
    : undefined
  if (!isText && !isReasoning && !error) {
    throw new LocalInferenceDispatchError('The local inference stream frame was invalid.')
  }
  const text = isText ? String(parsed.text) : ''
  const reasoning = isReasoning ? String(parsed.text) : ''
  return {
    ...(text ? { text } : {}),
    ...(reasoning ? { reasoning } : {}),
    ...(error ? { error } : {}),
  }
}

const decodeReceipt = (
  keyRing: NonNullable<ExecutionDependencies['atRestEncryptionKeyRing']>,
  binding: RunLocalInferenceBinding, invocationId: string, encryptedResult: Uint8Array,
): InferenceResult => {
  const result = LocalInferenceResultSchema.parse(openLocalInferenceAttempt(keyRing, encryptedResult))
  if (result.remoteHost !== null || result.remoteModel !== null || result.modelDigest !== binding.manifestDigest) {
    throw new LocalInferenceDispatchError('The local host reported an unpinned model.')
  }
  if (result.finishReason === 'error') throw new LocalInferenceDispatchError('The local inference host reported an error.')
  return {
    finishReason: result.finishReason,
    invocations: [{
      // The host's own model time; transport and queueing are the stage record's.
      invocationId, latencyMs: result.generationMs ?? 0, model: binding.modelName, operationType: 'chat',
      provider: 'openai-compatible', requestId: invocationId,
      usage: {
        ...(result.usage.inputTokens === null ? {} : { inputTokens: result.usage.inputTokens }),
        ...(result.usage.outputTokens === null ? {} : { outputTokens: result.usage.outputTokens }),
      },
    }],
    model: binding.modelName, outputText: result.content ?? '', provider: 'openai-compatible',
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
    || !await authorizeLocalInferenceRecipient(input.deps, input.context)) return null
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
    const result = decodeReceipt(keyRing, input.binding, attempt.invocationId, attempt.encryptedResult)
    if (result.toolCalls.length === 0) final = result
  }
  return final
}

/**
 * Durable local-device handoff.  The worker writes one sealed attempt then
 * waits on the receipt row; it never dials an endpoint or retries accepted
 * inference.  A restarted worker recovers the same invocation id/result.
 */
export const dispatchLocalInference = async (input: {
  binding: RunLocalInferenceBinding
  deps: ExecutionDependencies
  /** Once a host has taken the attempt, how long it may show no sign of life (`WORK_IDLE_LIMIT_MS`). */
  idleLimitMs: number
  maxOutputTokens?: number
  providerInput: ProviderInputFinalization
  runFence: string
  signal?: AbortSignal
  context: RunContext
  onReasoningDelta?: (text: string) => Promise<void>
  onTextDelta?: (text: string) => Promise<void>
  /** Ask the host for the model's separate thinking (a live, shown turn). */
  thinking: boolean
  /** How hard to think on that turn, in the vocabulary OpenAI-compatible servers accept. */
  reasoningEffort?: LocalInferenceReasoningEffort
  tools: ToolSchemaDescriptor[]
}): Promise<InferenceResult> => {
  // A provider input reaches the delivery store only after every ordered
  // component has a distinct source-adapter token. This stays before every
  // database read/write so an omitted adapter leaks neither an attempt nor a
  // frame byte.
  const messages = input.providerInput.kind === 'ready'
    ? openProvenancedProviderInput(input.providerInput.providerInput)
    : null
  if (!messages) {
    throw new LocalInferenceDispatchError('unclassified_input')
  }
  const atRestEncryptionKeyRing = input.deps.atRestEncryptionKeyRing
  if (!atRestEncryptionKeyRing) {
    throw new LocalInferenceDispatchError('Local inference secure storage is unavailable.')
  }
  // How the waiting dispatch hears about its attempt; the worker supplies both.
  const { localInferenceFrames: frames, pgListener: listener } = input.deps
  if (!frames || !listener) {
    throw new LocalInferenceDispatchError('Local inference delivery is unavailable in this process.')
  }
  // Independent live checks run together so their identical UOA entitlement
  // reads can share the existing in-flight request. Both must settle before
  // any attempt is persisted; no decision survives this admission boundary.
  const [current, recipientAuthorized] = await Promise.all([
    resolveRunLocalInferenceBinding(input.deps, input.context),
    authorizeLocalInferenceRecipient(input.deps, input.context),
  ])
  // This re-resolves the binding, host and live entitlement immediately before
  // persistence; its owner/custodian equality check is the recipient check,
  // not a fact trusted from the earlier run admission.
  if (
    current.kind !== 'local'
    || current.binding.bindingId !== input.binding.bindingId
    || current.binding.revision !== input.binding.revision
    || current.binding.manifestDigest !== input.binding.manifestDigest
    || current.binding.modelName !== input.binding.modelName
    || current.binding.numCtx !== input.binding.numCtx
  ) throw new LocalInferenceDispatchError('The selected local host needs repair.')
  if (!recipientAuthorized) {
    throw new LocalInferenceDispatchError('source_not_allowed')
  }

  input.signal?.throwIfAborted()
  const proposedDeadline = new Date(Date.now() + LOCAL_ATTEMPT_BACKSTOP_MS)
  const requestIdentity = {
    bindingId: input.binding.bindingId,
    bindingRevision: input.binding.revision,
    hostEpoch: input.binding.hostEpoch, hostId: input.binding.hostId,
    ...(input.maxOutputTokens === undefined ? {} : { maxOutputTokens: input.maxOutputTokens }),
    messages, modelDigest: input.binding.manifestDigest,
    modelName: input.binding.modelName, numCtx: input.binding.numCtx, protocolVersion: 1 as const,
    runId: input.context.run.id, ...(input.thinking ? { thinking: true } : {}),
    ...(input.thinking && input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
    tools: input.tools,
  }
  const requestDigest = localInferenceRequestDigest({
    ...requestIdentity, deadlineAt: proposedDeadline.toISOString(), runFence: input.runFence,
  })
  const attemptId = uuidFromDigest(digest({ requestDigest, type: 'attempt' }))
  const invocationId = localInferenceInvocationId({
    ...requestIdentity, deadlineAt: proposedDeadline.toISOString(), runFence: input.runFence,
  })
  const request: LocalInferenceAttemptRequest = {
    ...requestIdentity, attemptId, deadlineAt: proposedDeadline.toISOString(), invocationId, runFence: input.runFence,
  }
  try {
    assertLocalInferenceSerializedSize(request, LOCAL_INFERENCE_MAX_REQUEST_BYTES)
  } catch {
    throw new LocalInferenceDispatchError('The local inference request is too large.')
  }
  const existing = await input.deps.prisma.localInferenceAttempt.findUnique({
    where: { invocationId },
    select: {
      deadlineAt: true, dispatchFence: true, encryptedResult: true, id: true, modelDigest: true, requestDigest: true,
      state: true,
    },
  })
  if (existing && (existing.id !== request.attemptId || existing.requestDigest !== requestDigest
    || existing.modelDigest !== input.binding.manifestDigest)) {
    throw new LocalInferenceDispatchError('Local inference invocation conflict.')
  }
  // Reconnection cannot authorize a new request under an old native epoch.
  // The exact already-persisted result may still be consumed after the live
  // owner, binding, policy and disclosure checks above have succeeded.
  if (current.binding.hostEpoch !== input.binding.hostEpoch
    && !(existing?.state === 'completed' && existing.encryptedResult)) {
    throw new LocalInferenceDispatchError('The selected local host needs repair.')
  }
  // Listening before the row exists: nothing about this attempt can be
  // announced, or streamed, before its waiter is in place.
  const watch = watchLocalInferenceAttempt({ attemptId: request.attemptId, frames, listener })
  try {
    if (existing) watch.watchFrames(existing.dispatchFence)
    const dispatchFence = existing ? existing.dispatchFence : await input.deps.prisma.$transaction(async tx => {
      const run = await lockLocalInferenceRun(tx, input.context.run.id)
      input.signal?.throwIfAborted()
      if (!run || run.status !== 'running' || run.cancelRequestedAt) {
        throw new LocalInferenceDispatchError('The local inference run is no longer active.')
      }
      if (proposedDeadline <= new Date()) throw new LocalInferenceDispatchError('The local inference attempt timed out.')
      const created = await tx.localInferenceAttempt.create({
        data: {
          bindingId: input.binding.bindingId, deadlineAt: proposedDeadline, encryptedRequest: Uint8Array.from(
            sealLocalInferenceAttempt(atRestEncryptionKeyRing, request),
          ), hostEpoch: input.binding.hostEpoch, hostId: input.binding.hostId,
          id: request.attemptId, invocationId, modelDigest: input.binding.manifestDigest,
          organizationId: input.context.channel.organizationId,
          requestDigest, runFence: input.runFence, runId: input.context.run.id,
        },
        select: { dispatchFence: true },
      })
      watch.watchFrames(created.dispatchFence)
      // Delivered at commit: the API replica holding this host's socket (or
      // a sibling's on the same resource) offers the attempt at once.
      await notifyLocalInferenceAttempt(tx, { attemptId: request.attemptId, event: 'queued', hostId: input.binding.hostId })
      return created.dispatchFence
    })
    return await awaitLocalInferenceReceipt({
      atRestEncryptionKeyRing, binding: input.binding, deadlineAt: existing?.deadlineAt ?? proposedDeadline,
      deps: input.deps, dispatchFence, invocationId, attemptId: request.attemptId, watch,
      idleLimitMs: input.idleLimitMs, pickupBy: Date.now() + LOCAL_PICKUP_DEADLINE_MS,
      ...(input.onReasoningDelta ? { onReasoningDelta: input.onReasoningDelta } : {}),
      ...(input.onTextDelta ? { onTextDelta: input.onTextDelta } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    })
  } finally {
    watch.close()
  }
}

/** How the worker ended an unfinished attempt, as its row records it. */
const ATTEMPT_ENDINGS = {
  cancelled: { state: 'cancelled', failureReason: 'cancelled' },
  deadline: { state: 'expired', failureReason: 'deadline_exceeded' },
  idle: { state: 'expired', failureReason: 'idle_limit' },
} as const

/**
 * End an unfinished attempt from the worker's side and tell the host at once
 * (`cancelled`), in the transaction that made the end durable, so it stops
 * generating rather than finishing an answer nobody will read. Nothing waits
 * for the host to confirm.
 */
const endAttempt = async (
  input: { attemptId: string; binding: RunLocalInferenceBinding; deps: ExecutionDependencies },
  ending: keyof typeof ATTEMPT_ENDINGS,
): Promise<void> => {
  await input.deps.prisma.$transaction(async (tx) => {
    const ended = await tx.localInferenceAttempt.updateMany({
      where: { id: input.attemptId, state: { in: ['queued', 'leased', 'accepted'] } },
      data: { ...ATTEMPT_ENDINGS[ending], terminalAt: new Date() },
    })
    if (ended.count > 0) {
      await notifyLocalInferenceAttempt(tx, { attemptId: input.attemptId, event: 'cancelled', hostId: input.binding.hostId })
    }
  })
}

/**
 * Wait for the receipt, publishing the attempt's frames while they arrive in
 * order. The attempt row is read — under the run and attempt locks — only when
 * a read is due: announced, after a listener reconnect, at the attempt's lease
 * expiry, at its pickup deadline, when its idle limit would pass, or at its
 * signed deadline. The receipt is the only source of the answer; frames are a
 * preview of it, and whatever a gap kept from the preview is published from
 * the receipt, so the streamed text is the receipt's text once.
 */
const awaitLocalInferenceReceipt = async (input: {
  atRestEncryptionKeyRing: NonNullable<ExecutionDependencies['atRestEncryptionKeyRing']>
  attemptId: string
  binding: RunLocalInferenceBinding
  deadlineAt: Date
  deps: ExecutionDependencies
  /** The fence frames are watched under; a read showing another one ends the preview. */
  dispatchFence: number
  idleLimitMs: number
  invocationId: string
  onReasoningDelta?: (text: string) => Promise<void>
  onTextDelta?: (text: string) => Promise<void>
  /** Epoch ms by which a host must have taken the attempt. */
  pickupBy: number
  signal?: AbortSignal
  watch: LocalInferenceAttemptWatch
}): Promise<InferenceResult> => {
  const stream = { next: 1, reasoningLength: 0, stopped: false, textLength: 0 }
  let leaseExpiresAt: number | null = null
  // Null until a host has taken the attempt; then its last sign of life — the
  // acceptance, then every frame, the first token's included. A model may take
  // minutes to think before it streams; only the idle limit passing ends it.
  const life = { last: null as number | null }
  const alive = (at: number): void => { life.last = Math.max(life.last ?? at, at) }
  // The attempt changes state on its own clock only at the deadline and the
  // lease expiry; a host that stops renewing its lease is found expired by the
  // read at expiry. Pickup and idle are the worker's own two instants.
  const nextReadAt = (): number => Math.min(input.deadlineAt.getTime(), leaseExpiresAt ?? Infinity,
    life.last === null ? input.pickupBy : life.last + input.idleLimitMs)
  // A frame applies only in order: the next sequence of the dispatch fence the
  // attempt carries. An earlier one is a repeat; a later one means a frame was
  // lost, so the preview stops there and the receipt completes it.
  const applyFrames = async (): Promise<void> => {
    for (const frame of input.watch.takeFrames()) {
      alive(Date.now())
      if (stream.stopped || frame.dispatchFence !== input.dispatchFence || frame.sequence < stream.next) continue
      if (frame.sequence > stream.next) {
        stream.stopped = true
        continue
      }
      let event: unknown
      try {
        event = JSON.parse(Buffer.from(frame.data, 'base64url').toString('utf8')) as unknown
      } catch {
        throw new LocalInferenceDispatchError('The local inference stream frame was invalid.', { retryable: true })
      }
      const { error, reasoning, text } = localInferenceFrameEvent(event)
      stream.next += 1
      if (error) throw new LocalInferenceDispatchError(error)
      if (reasoning) {
        stream.reasoningLength += reasoning.length
        await input.onReasoningDelta?.(reasoning)
      }
      if (text) {
        stream.textLength += text.length
        await input.onTextDelta?.(text)
      }
    }
  }
  try {
    let readDue = true
    for (;;) {
      input.signal?.throwIfAborted()
      if (readDue) {
        const { state, attempt: row } = await input.deps.prisma.$transaction(tx =>
          inspectLocalInferenceAttemptLifecycle(tx, { attemptId: input.attemptId }))
        // A receipt accepted before expiry remains recoverable after the run or
        // host generation ends. This path never dispatches another request.
        if (state === 'completed' && row?.encryptedResult) {
          await applyFrames()
          const result = decodeReceipt(input.atRestEncryptionKeyRing, input.binding, input.invocationId,
            row.encryptedResult)
          const reasoningTail = result.reasoningText?.slice(stream.reasoningLength)
          if (reasoningTail) await input.onReasoningDelta?.(reasoningTail)
          const textTail = result.outputText.slice(stream.textLength)
          if (textTail) await input.onTextDelta?.(textTail)
          return result
        }
        if (state === 'expired') throw localInferenceExpiryError(row)
        if (state !== 'active') {
          throw new LocalInferenceDispatchError(row?.failureReason ?? 'The local inference run is no longer active.')
        }
        if (Date.now() >= input.deadlineAt.getTime()) break
        // A re-dispatch under another fence ends the preview; the receipt completes it.
        if (row?.dispatchFence !== input.dispatchFence) stream.stopped = true
        leaseExpiresAt = row?.leaseExpiresAt?.getTime() ?? null
        if (row?.acceptedAt) alive(row.acceptedAt.getTime())
        await applyFrames()
        if (life.last === null && Date.now() >= input.pickupBy) {
          await endAttempt(input, 'deadline')
          throw new LocalInferenceDispatchError('The local inference attempt timed out.',
            { notice: 'local_pickup_deadline' })
        }
        if (life.last !== null && Date.now() >= life.last + input.idleLimitMs) {
          await endAttempt(input, 'idle')
          throw new WorkIdleError(input.binding.modelName, input.idleLimitMs)
        }
      }
      await applyFrames()
      readDue = await input.watch.wait(nextReadAt(), input.signal)
    }
  } catch (error) {
    // An actual queue drain hands the generation to a successor. A person's
    // Stop or Pause, or any other abort, withdraws the attempt so the host
    // stops generating.
    if (input.signal?.aborted && !(input.signal.reason instanceof RunDrainedError)) {
      await endAttempt(input, 'cancelled')
    }
    if (input.signal?.aborted) throw input.signal.reason
    throw error
  }
  await endAttempt(input, 'deadline')
  const expired = await input.deps.prisma.localInferenceAttempt.findUnique({
    where: { id: input.attemptId },
  })
  throw localInferenceExpiryError(expired)
}
