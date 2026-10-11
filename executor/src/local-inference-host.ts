import {
  LOCAL_INFERENCE_PROTOCOL_VERSION,
  LocalInferenceResourceAdmissionSchema,
  LocalInferenceResourceControlSchema,
  type LocalInferenceAttemptRequest,
  type LocalInferenceResult,
  type LocalInferenceEnvelopePurpose,
  type ModelCapabilitySnapshot,
  type ObservedLocalModel,
} from '@nessie/schemas'
import { signLocalInferenceEnvelope, signLocalInferenceResourceAttachment } from '@nessie/local-inference-host'

import {
  LocalInferenceApiError,
  type LocalInferenceAttemptLease,
  type LocalInferenceDaemonApi,
  type LocalInferenceResultReceipt as ApiResultReceipt,
} from './local-inference-api.js'
import {
  EncryptedLocalInferenceReceiptJournal,
  LocalInferenceReceiptError,
  type LocalInferenceResultReceipt as JournalResultReceipt,
} from './local-inference-receipts.js'
import {
  isStructurallyLocalOllamaModel,
  observeOllamaInventory,
  type ObservedOllamaModel,
} from './ollama-observed.js'
import { type OllamaFetch } from './ollama-client.js'
import {
  LocalInferenceSlotFencedError, type LocalInferenceCoordinator, type LocalInferenceCoordinatorLease,
} from './local-inference-coordinator.js'
import { encodeLocalInferenceFrames, type LocalInferenceStreamFrameType } from './local-inference-frames.js'
import { LocalInferenceFrameDelivery } from './local-inference-frame-delivery.js'
import { runLocalInferenceGeneration } from './local-inference-generation.js'
import { localInferenceFailure, type LocalInferenceFailure } from './local-inference-failure.js'
import type { LocalInferenceBackend } from './local-inference-backend.js'

const CONTROL_POLL_INTERVAL_MS = 250

/**
 * The server answered the poll itself and refused it (a client error), so it
 * admitted nothing under this token. Only a lost or timed-out answer leaves
 * an admission the same token must go back for.
 */
const definitivePollRefusal = (error: unknown): boolean => error instanceof LocalInferenceApiError
  && error.status !== undefined && error.status >= 400 && error.status < 500

export type LocalInferenceHostIdentity = {
  connectionEpoch: string
  executorConnectionEpoch?: string
  hostId: string
  machinePrivateKey: string
  organizationId: string
}

export type LocalInferencePollOutcome =
  | { kind: 'idle' }
  | { kind: 'refused'; reason: 'protected_storage_unavailable' }
  | { attemptId: string; kind: 'completed' }
  | { attemptId: string; kind: 'fenced' }

type EligibleModel = ObservedOllamaModel

const knownCapabilities = (model: ObservedOllamaModel): ObservedLocalModel['capabilities'] => {
  const capabilities = new Set<ObservedLocalModel['capabilities'][number]>()
  // These are documented Ollama capability values, not a model-name heuristic.
  if (model.capabilities.includes('completion')) capabilities.add('text')
  if (model.capabilities.includes('tools')) capabilities.add('tools')
  if (model.capabilities.includes('structured_output')) capabilities.add('json_schema')
  if (model.capabilities.includes('thinking')) capabilities.add('thinking')
  return [...capabilities]
}

const publishedModel = (model: ObservedOllamaModel, reportedAt: string): ObservedLocalModel => ({
  capabilities: knownCapabilities(model),
  ...(model.identitySource ? { identitySource: model.identitySource } : {}),
  manifestDigest: model.manifestDigest,
  name: model.name,
  numCtxCap: model.numCtxCap,
  ...(model.maxOutputTokens ? { maxOutputTokens: model.maxOutputTokens } : {}),
  ...(model.modelRevision ? { modelRevision: model.modelRevision } : {}),
  remoteHost: model.remoteHost,
  remoteModel: model.remoteModel,
  reportedAt,
  sizeBytes: model.sizeBytes,
})

const deadlinePassed = (attempt: LocalInferenceAttemptRequest, now: Date): boolean => (
  new Date(attempt.deadlineAt).valueOf() <= now.valueOf()
)

const matchesSelectedModel = (
  model: ObservedOllamaModel,
  attempt: LocalInferenceAttemptRequest,
): model is EligibleModel => (
  isStructurallyLocalOllamaModel(model)
  && model.name === attempt.modelName
  && model.manifestDigest === attempt.modelDigest
)

const capabilityFor = (
  attempt: LocalInferenceAttemptRequest,
  model: EligibleModel,
  now: Date,
): ModelCapabilitySnapshot => ({
  discoveredAt: now.toISOString(),
  lastVerifiedAt: now.toISOString(),
  ...(model.numCtxCap === null ? {} : { maxInputTokens: model.numCtxCap }),
  ...((model.maxOutputTokens ?? attempt.maxOutputTokens) === undefined ? {}
    : { maxOutputTokens: model.maxOutputTokens ?? attempt.maxOutputTokens }),
  model: attempt.modelName,
  provider: 'local_device',
  source: model.identitySource === 'owner_configuration' ? 'manual' as const : 'live' as const,
  structuredOutputMode: knownCapabilities(model).includes('json_schema') ? 'native-json' as const : 'text-only' as const,
  supportsChat: true,
  supportsEmbeddings: false,
  supportsModelDiscovery: true,
  supportsStreaming: true,
  supportsVision: false,
  systemPromptMode: 'native' as const,
  toolCallingMode: knownCapabilities(model).includes('tools') ? 'native' as const : 'disabled' as const,
  toolResultMode: 'native-tool-message' as const,
  usageReporting: {
    cachedInputTokens: false,
    cachedOutputTokens: false,
    cacheReadTokens: false,
    cacheWriteTokens: false,
    inputTokens: true,
    outputTokens: true,
    providerReportedCost: false,
  },
})

const errorResult = (
  attempt: LocalInferenceAttemptRequest,
  model: EligibleModel,
  now: Date,
): LocalInferenceResult => ({
  capability: capabilityFor(attempt, model, now),
  content: null,
  finishReason: 'error',
  modelDigest: attempt.modelDigest,
  remoteHost: null,
  remoteModel: null,
  toolCalls: [],
  usage: { inputTokens: null, outputTokens: null },
})

/**
 * A single-host relay loop. Nothing in its public surface permits a model to
 * select a URL, header, command or a different local model. The pairing/native
 * layer supplies its already-authorized identity and protected receipt journal.
 */
export class LocalInferenceHostLoop {
  #active = new Map<string, AbortController>()
  #frameSequences = new Map<string, number>()
  #polling = false
  #stopped = false
  #pendingPoll: LocalInferenceCoordinatorLease | null = null
  #sequences = new Map<LocalInferenceEnvelopePurpose, number>()
  #frames: LocalInferenceFrameDelivery

  constructor(private readonly dependencies: {
    api: LocalInferenceDaemonApi
    backend?: LocalInferenceBackend
    coordinator: Pick<LocalInferenceCoordinator, 'identity' | 'control' | 'syncControl' | 'healthReason' | 'acquire' | 'flushTerminations'>
    fetchImpl?: OllamaFetch
    identity: LocalInferenceHostIdentity
    isPaused: () => boolean
    journal: EncryptedLocalInferenceReceiptJournal
    controlIntervalMs?: number
    now?: () => Date
    onFailure?: (failure: LocalInferenceFailure & { attemptId: string; generationTerminated: boolean }) => void
    origin: string
  }) {
    this.#frames = new LocalInferenceFrameDelivery({
      api: dependencies.api, envelope: (frame) => this.envelope('frames', frame),
    })
  }

  async heartbeat(): Promise<void> {
    await this.syncResource()
    const now = this.now()
    const inventory = this.dependencies.backend
      ? { models: await this.dependencies.backend.observe() }
      : await observeOllamaInventory(this.dependencies.origin, this.dependencies.fetchImpl)
    const heartbeat = {
      inventory: inventory.models.map((model) => publishedModel(model, now.toISOString())),
      paused: this.dependencies.isPaused() || (await this.dependencies.coordinator.control()).paused,
    }
    await this.dependencies.api.heartbeat({ envelope: this.envelope('heartbeat', heartbeat), heartbeat })
  }

  async pollOnce(): Promise<LocalInferencePollOutcome> {
    if (this.#polling || this.#stopped || this.dependencies.isPaused()) return { kind: 'idle' }
    this.#polling = true
    let pollingReleased = false
    const releasePoll = () => { if (!pollingReleased) { pollingReleased = true; this.#polling = false } }
    let slot: LocalInferenceCoordinatorLease | null = null
    let bound = false
    let ran = false
    let answered = false
    let refused = false
    try {
      let pending: JournalResultReceipt[]
      try { pending = await this.dependencies.journal.pending() }
      catch (error) {
        if (error instanceof LocalInferenceReceiptError) return { kind: 'refused', reason: 'protected_storage_unavailable' }
        throw error
      }
      for (const receipt of pending) await this.submitReceipt(receipt)
      if (pending[0]) return { attemptId: pending[0].attemptId, kind: 'completed' }
      await this.flushTerminations()
      slot = this.#pendingPoll ?? await this.dependencies.coordinator.acquire(this.dependencies.identity.hostId)
      if (!slot) return { kind: 'idle' }
      this.#pendingPoll = slot
      const poll = { requestId: slot.requestId }
      let lease: LocalInferenceAttemptLease
      try {
        lease = await this.dependencies.api.poll({ envelope: this.envelope('poll', poll), poll })
      } catch (error) {
        refused = definitivePollRefusal(error)
        throw error
      }
      if (lease.attempt === null && lease.dispatchFence === null && lease.admission === null) {
        answered = true
        return { kind: 'idle' }
      }
      if (!lease.attempt || !lease.admission) throw new Error('Local inference poll response is incomplete.')
      const admission = LocalInferenceResourceAdmissionSchema.parse(lease.admission)
      try {
        await slot.bind({ ...admission, attemptId: lease.attempt.attemptId })
      } catch (error) {
        if (!(error instanceof LocalInferenceSlotFencedError)) throw error
        // The token's slot was reclaimed while its answer was on the way. The
        // model was never invoked, so that is the one honest terminal proof,
        // and the server releases the admission it had committed for it.
        this.#pendingPoll = null
        answered = true
        slot = null
        const termination = { ...admission, attemptId: lease.attempt.attemptId, confirmed: true }
        await this.dependencies.api.terminateAttempt({ envelope: this.envelope('termination', termination), termination })
        return { attemptId: lease.attempt.attemptId, kind: 'fenced' }
      }
      bound = true
      answered = true
      if (this.#stopped || (await this.dependencies.coordinator.control()).paused) {
        return { attemptId: lease.attempt.attemptId, kind: 'fenced' }
      }
      if (lease.dispatchFence === null || !Number.isSafeInteger(lease.dispatchFence) || lease.dispatchFence < 1) {
        return { attemptId: lease.attempt.attemptId, kind: 'fenced' }
      }
      if (!this.isCurrentLease(lease.attempt)) return { attemptId: lease.attempt.attemptId, kind: 'fenced' }
      if (deadlinePassed(lease.attempt, this.now())) return { attemptId: lease.attempt.attemptId, kind: 'fenced' }

      const journalReceipt = { attemptId: lease.attempt.attemptId, dispatchFence: lease.dispatchFence }
      let recovered: JournalResultReceipt | undefined
      try {
        recovered = await this.dependencies.journal.get(journalReceipt)
      } catch (error) {
        if (error instanceof LocalInferenceReceiptError) {
          return { kind: 'refused', reason: 'protected_storage_unavailable' }
        }
        throw error
      }
      if (recovered !== undefined) {
        await this.submitReceipt(recovered)
        return { attemptId: lease.attempt.attemptId, kind: 'completed' }
      }
      ran = true
      this.#pendingPoll = null
      releasePoll()
      return await this.run(lease.attempt, lease.dispatchFence, slot)
    } finally {
      try {
        if (answered && bound && !pollingReleased) this.#pendingPoll = null
        if (slot && (answered || refused) && !bound) {
          // A busy shared mutation can refuse release. Keep its token until
          // release is durable, so the next poll can settle this same slot.
          // A slot another transport already reclaimed needs no release.
          try { await slot.releaseIdle() }
          catch (error) { if (!(error instanceof LocalInferenceSlotFencedError)) throw error }
          this.#pendingPoll = null
        }
        if (slot && bound && !ran) await slot.finish(true)
        await this.flushTerminations()
        if (this.#stopped && this.#pendingPoll) await this.#pendingPoll.abandonPoll()
      } finally { releasePoll() }
    }
  }

  cancel(attemptId: string): void {
    this.#active.get(attemptId)?.abort('cancelled')
  }

  /** Stop every in-flight local request when this host loses its authority. */
  stop(): void {
    this.#stopped = true
    for (const controller of this.#active.values()) controller.abort('host_stopped')
    if (!this.#polling && this.#pendingPoll) void this.#pendingPoll.abandonPoll().catch(() => undefined)
  }

  private async run(
    attempt: LocalInferenceAttemptRequest, dispatchFence: number, slot: LocalInferenceCoordinatorLease,
  ): Promise<LocalInferencePollOutcome> {
    let invoked = false
    let confirmed = false
    let receiptRecorded = false
    const controller = new AbortController()
    this.#active.set(attempt.attemptId, controller)
    this.#frameSequences.set(attempt.attemptId, 1)
    const remainingMs = new Date(attempt.deadlineAt).valueOf() - this.now().valueOf()
    const deadlineTimer = setTimeout(() => controller.abort('deadline_exceeded'), Math.max(1, remainingMs))
    let controlPending = false
    const controlTimer = setInterval(() => {
      if (controlPending || controller.signal.aborted) return
      controlPending = true
      const control = { attemptId: attempt.attemptId, dispatchFence }
      void this.dependencies.api.control({ envelope: this.envelope('control', control), control })
        .then((response) => {
          if (response.state !== 'active') controller.abort(response.state)
        })
        .catch(() => undefined)
        .finally(() => { controlPending = false })
    }, this.dependencies.controlIntervalMs ?? CONTROL_POLL_INTERVAL_MS)
    let model: EligibleModel | undefined
    try {
      model = await this.selectedModel(attempt)
      if (model === undefined || (attempt.tools.length > 0 && !knownCapabilities(model).includes('tools'))) {
        await this.submitErrorFrame(attempt, dispatchFence, model === undefined ? 'model_missing' : 'unsupported_capability')
        return { attemptId: attempt.attemptId, kind: 'fenced' }
      }
      if (model.numCtxCap !== null && attempt.numCtx > model.numCtxCap) {
        await this.submitErrorFrame(attempt, dispatchFence, 'context_too_large')
        return { attemptId: attempt.attemptId, kind: 'fenced' }
      }

      invoked = true
      const result = await this.invoke(attempt, dispatchFence, model, controller.signal, async () => {
        await slot.finish(true)
        confirmed = true
      })
      // A second observation catches a selected tag changing while Ollama was
      // generating. A terminal result is never accepted on that stale digest.
      if (await this.selectedModel(attempt) === undefined) return { attemptId: attempt.attemptId, kind: 'fenced' }
      const receipt = { attemptId: attempt.attemptId, dispatchFence, result }
      await this.dependencies.journal.record(receipt)
      receiptRecorded = true
      await this.submitReceipt(receipt)
      return { attemptId: attempt.attemptId, kind: 'completed' }
    } catch (error) {
      const failure = localInferenceFailure(error)
      const diagnostic = { attemptId: attempt.attemptId, generationTerminated: confirmed, ...failure }
      if (this.dependencies.onFailure) this.dependencies.onFailure(diagnostic)
      else console.error('[nessie-executor] local inference failed:', diagnostic)
      // A durable successful receipt owns recovery. A lost result ACK must not
      // poison its already streamed answer with a new error frame or receipt.
      if (receiptRecorded) return { attemptId: attempt.attemptId, kind: 'completed' }
      if (model === undefined) return { attemptId: attempt.attemptId, kind: 'fenced' }
      await this.submitErrorFrame(attempt, dispatchFence, failure.code).catch(() => undefined)
      const receipt = { attemptId: attempt.attemptId, dispatchFence, result: errorResult(attempt, model, this.now()) }
      try {
        await this.dependencies.journal.record(receipt)
        await this.submitReceipt(receipt)
      } catch {
        // The receipt remains in protected storage for a duplicate lease. No
        // retry here can rerun a model call whose outcome is already ambiguous.
      }
      return { attemptId: attempt.attemptId, kind: 'completed' }
    } finally {
      clearTimeout(deadlineTimer)
      clearInterval(controlTimer)
      this.#active.delete(attempt.attemptId)
      this.#frameSequences.delete(attempt.attemptId)
      if (!confirmed) { controller.abort('host_failed'); await slot.finish(!invoked) }
    }
  }

  private invoke(
    attempt: LocalInferenceAttemptRequest,
    dispatchFence: number,
    model: EligibleModel,
    signal: AbortSignal,
    terminal: () => Promise<void>,
  ): Promise<LocalInferenceResult> {
    return runLocalInferenceGeneration({
      attempt, capability: () => capabilityFor(attempt, model, this.now()),
      fetchImpl: this.dependencies.fetchImpl, origin: this.dependencies.origin, signal, terminal,
      stream: this.dependencies.backend?.stream,
      think: attempt.thinking === true && knownCapabilities(model).includes('thinking'),
      publish: async (type: LocalInferenceStreamFrameType, text: string) => {
        for (const data of encodeLocalInferenceFrames(type, text)) {
          await this.#frames.submit({
            attemptId: attempt.attemptId, data, dispatchFence,
            sequence: this.nextFrameSequence(attempt.attemptId),
          }, signal)
        }
      },
    })
  }

  private async submitErrorFrame(
    attempt: LocalInferenceAttemptRequest,
    dispatchFence: number,
    code: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const frame = {
      attemptId: attempt.attemptId,
      data: Buffer.from(JSON.stringify({ message: code, retryable: false, type: 'response.error' })).toString('base64url'),
      dispatchFence,
      sequence: this.nextFrameSequence(attempt.attemptId),
    }
    await this.#frames.submit(frame, signal)
  }

  private async submitReceipt(receipt: JournalResultReceipt): Promise<void> {
    const apiReceipt: ApiResultReceipt = receipt
    try {
      await this.dependencies.api.submitResult({ envelope: this.envelope('result', apiReceipt), receipt: apiReceipt })
    } catch (error) {
      // A current signed host may learn that an expired/fenced result can no
      // longer be accepted; discard that receipt without re-running its model.
      if (!(error instanceof LocalInferenceApiError) || error.code !== 'LOCAL_ATTEMPT_FENCED') throw error
    }
    await this.dependencies.journal.acknowledge(receipt)
  }

  async syncResource(action?: 'pause' | 'resume'): Promise<void> {
    const coordinator = this.dependencies.coordinator
    const current = await coordinator.control()
    const requestedAction = action ?? current.pendingAction ?? undefined
    const attachment = {
      connectionEpoch: this.dependencies.identity.connectionEpoch, hostId: this.dependencies.identity.hostId,
      organizationId: this.dependencies.identity.organizationId, publicKey: coordinator.identity.publicKey,
    }
    const resource = {
      attachment: {
        ...attachment, signature: signLocalInferenceResourceAttachment(attachment, coordinator.identity.privateKey),
      },
      controlRevision: current.controlRevision, healthReason: await coordinator.healthReason(), paused: current.paused,
      ...(requestedAction ? { action: requestedAction } : {}),
    }
    const control = await this.dependencies.api.attachResource({ envelope: this.envelope('resource', resource), resource })
    await coordinator.syncControl(LocalInferenceResourceControlSchema.parse(control), requestedAction)
    await this.flushTerminations()
  }

  private async flushTerminations(): Promise<void> {
    await this.dependencies.coordinator.flushTerminations(async (termination) => {
      await this.dependencies.api.terminateAttempt({ envelope: this.envelope('termination', termination), termination })
    })
  }

  private async selectedModel(attempt: LocalInferenceAttemptRequest): Promise<EligibleModel | undefined> {
    const inventory = this.dependencies.backend
      ? { models: await this.dependencies.backend.observe() }
      : await observeOllamaInventory(this.dependencies.origin, this.dependencies.fetchImpl)
    return inventory.models.find((model) => matchesSelectedModel(model, attempt))
  }

  private envelope(purpose: LocalInferenceEnvelopePurpose, body: unknown) {
    const next = (this.#sequences.get(purpose) ?? 0) + 1
    this.#sequences.set(purpose, next)
    return signLocalInferenceEnvelope({
      body,
      header: {
        connectionEpoch: this.dependencies.identity.connectionEpoch,
        ...(this.dependencies.identity.executorConnectionEpoch === undefined
          ? {}
          : { executorConnectionEpoch: this.dependencies.identity.executorConnectionEpoch }),
        hostId: this.dependencies.identity.hostId,
        organizationId: this.dependencies.identity.organizationId,
        protocolVersion: LOCAL_INFERENCE_PROTOCOL_VERSION,
        purpose,
        sentAt: this.now().toISOString(),
        sequence: next,
      },
      machinePrivateKey: this.dependencies.identity.machinePrivateKey,
    })
  }

  private isCurrentLease(attempt: LocalInferenceAttemptRequest): boolean {
    try {
      return attempt.hostId === this.dependencies.identity.hostId
        && BigInt(attempt.hostEpoch) === BigInt(this.dependencies.identity.connectionEpoch)
    } catch {
      return false
    }
  }

  private nextFrameSequence(attemptId: string): number {
    const next = this.#frameSequences.get(attemptId)
    if (next === undefined) throw new Error('No active local inference frame sequence.')
    this.#frameSequences.set(attemptId, next + 1)
    return next
  }

  private now(): Date {
    return this.dependencies.now?.() ?? new Date()
  }
}
