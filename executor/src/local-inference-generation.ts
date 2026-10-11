import type { LocalInferenceAttemptRequest, LocalInferenceResult, ModelCapabilitySnapshot } from '@nessie/schemas'

import { LocalInferenceFrameDeliveryError } from './local-inference-frame-delivery.js'
import type { LocalInferenceStreamFrameType } from './local-inference-frames.js'
import type { OllamaFetch } from './ollama-client.js'
import { OllamaChatError, streamOllamaChat } from './ollama-chat.js'
import type { LocalInferenceBackend } from './local-inference-backend.js'

const MAX_OUTPUT_BYTES = 512 * 1024
/**
 * Deltas within this window travel as one signed frame. A model emits tens of
 * tokens a second and every frame is a signed round trip to the server, so a
 * frame per token made the relay, not the model, the pace of every answer.
 */
export const FRAME_COALESCE_MS = 150
const FRAME_COALESCE_BYTES = 8 * 1024

type Publish = (type: LocalInferenceStreamFrameType, text: string) => Promise<void>

/**
 * Buffers a stream's deltas into bounded, ordered frames and delivers them
 * beside the model stream rather than inside it. An ambiguous delivery keeps
 * the stream draining under its existing bounds (the server may hold the ACK
 * that was lost); any other relay refusal stops the next push.
 */
class CoalescingFramePublisher {
  #type: LocalInferenceStreamFrameType | undefined
  #text = ''
  #timer: NodeJS.Timeout | undefined
  #chain: Promise<void> = Promise.resolve()
  #deliveryError: LocalInferenceFrameDeliveryError | undefined
  #failure: { error: unknown } | undefined

  constructor(private readonly publish: Publish, private readonly windowMs: number) {}

  get deliveryError(): LocalInferenceFrameDeliveryError | undefined { return this.#deliveryError }
  get failure(): unknown { return this.#failure?.error }

  push(type: LocalInferenceStreamFrameType, text: string): void {
    if (this.#failure) throw this.#failure.error
    if (this.#type !== undefined && this.#type !== type) this.flush()
    this.#type = type
    this.#text += text
    if (Buffer.byteLength(this.#text, 'utf8') >= FRAME_COALESCE_BYTES) this.flush()
    else if (!this.#timer) this.#timer = setTimeout(() => this.flush(), this.windowMs)
  }

  flush(): void {
    if (this.#timer) { clearTimeout(this.#timer); this.#timer = undefined }
    const type = this.#type
    const text = this.#text
    this.#text = ''
    if (type === undefined || !text) return
    this.#chain = this.#chain.then(() => this.deliver(type, text))
  }

  /** Every frame pushed so far is delivered or diagnosed. */
  async settle(): Promise<void> {
    this.flush()
    await this.#chain
    if (this.#failure) throw this.#failure.error
  }

  private async deliver(type: LocalInferenceStreamFrameType, text: string): Promise<void> {
    if (this.#deliveryError || this.#failure) return
    try { await this.publish(type, text) }
    catch (error) {
      if (error instanceof LocalInferenceFrameDeliveryError) this.#deliveryError = error
      else this.#failure = { error }
    }
  }
}

/** Validate one model stream; a relay failure cannot invent or discard a terminal proof. */
export const runLocalInferenceGeneration = async (input: {
  attempt: LocalInferenceAttemptRequest
  capability: () => ModelCapabilitySnapshot
  coalesceMs?: number
  fetchImpl?: OllamaFetch
  origin: string
  signal: AbortSignal
  think: boolean
  stream?: LocalInferenceBackend['stream']
  publish: Publish
  terminal: () => Promise<void>
}): Promise<LocalInferenceResult> => {
  let content = ''
  let reasoning = ''
  let finishReason: LocalInferenceResult['finishReason'] = 'other'
  let inputTokens: number | null = null
  let outputTokens: number | null = null
  let toolCalls: LocalInferenceResult['toolCalls'] = []
  const frames = new CoalescingFramePublisher(input.publish, input.coalesceMs ?? FRAME_COALESCE_MS)
  try {
    for await (const event of (input.stream ?? streamOllamaChat)(input)) {
      if (event.thinking !== undefined) {
        if (Buffer.byteLength(reasoning + event.thinking, 'utf8') > MAX_OUTPUT_BYTES) {
          throw new OllamaChatError('protocol_error')
        }
        reasoning += event.thinking
        frames.push('reasoning_text.delta', event.thinking)
      }
      if (event.text !== undefined) {
        if (Buffer.byteLength(content + event.text, 'utf8') > MAX_OUTPUT_BYTES) throw new OllamaChatError('protocol_error')
        content += event.text
        frames.push('output_text.delta', event.text)
      }
      if (event.toolCalls !== undefined) toolCalls = event.toolCalls
      if (event.done) {
        finishReason = event.finishReason ?? 'other'
        inputTokens = event.inputTokens ?? null
        outputTokens = event.outputTokens ?? null
      }
    }
    await frames.settle()
  } catch (error) {
    // Retain the first failed delivery diagnosis. An incomplete drain still
    // lacks a terminal proof and must not be reported as another model call.
    await frames.settle().catch(() => undefined)
    throw frames.deliveryError ?? frames.failure ?? error
  }
  await input.terminal()
  if (frames.deliveryError) throw frames.deliveryError
  return {
    capability: input.capability(),
    content: content || null,
    finishReason,
    modelDigest: input.attempt.modelDigest,
    reasoning: reasoning || null,
    remoteHost: null,
    remoteModel: null,
    toolCalls,
    usage: { inputTokens, outputTokens },
  }
}
