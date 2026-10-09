import type { LocalInferenceAttemptRequest, LocalInferenceResult, ModelCapabilitySnapshot } from '@nessie/schemas'

import { LocalInferenceFrameDeliveryError } from './local-inference-frame-delivery.js'
import type { LocalInferenceStreamFrameType } from './local-inference-frames.js'
import type { OllamaFetch } from './ollama-client.js'
import { OllamaChatError, streamOllamaChat } from './ollama-chat.js'
import type { LocalInferenceBackend } from './local-inference-backend.js'

const MAX_OUTPUT_BYTES = 512 * 1024

/** Validate one model stream; a relay failure cannot invent or discard a terminal proof. */
export const runLocalInferenceGeneration = async (input: {
  attempt: LocalInferenceAttemptRequest
  capability: () => ModelCapabilitySnapshot
  fetchImpl?: OllamaFetch
  origin: string
  signal: AbortSignal
  think: boolean
  stream?: LocalInferenceBackend['stream']
  publish: (type: LocalInferenceStreamFrameType, text: string) => Promise<void>
  terminal: () => Promise<void>
}): Promise<LocalInferenceResult> => {
  let content = ''
  let reasoning = ''
  let finishReason: LocalInferenceResult['finishReason'] = 'other'
  let inputTokens: number | null = null
  let outputTokens: number | null = null
  let toolCalls: LocalInferenceResult['toolCalls'] = []
  let deliveryError: LocalInferenceFrameDeliveryError | undefined
  const publish = async (type: LocalInferenceStreamFrameType, text: string): Promise<void> => {
    if (deliveryError) return
    try { await input.publish(type, text) }
    catch (error) {
      if (!(error instanceof LocalInferenceFrameDeliveryError)) throw error
      // The same open request may already have finished behind an ambiguous
      // ACK. Drain under its existing bounds; never start a replacement call.
      deliveryError = error
    }
  }
  try {
    for await (const event of (input.stream ?? streamOllamaChat)(input)) {
      if (event.thinking !== undefined) {
        if (Buffer.byteLength(reasoning + event.thinking, 'utf8') > MAX_OUTPUT_BYTES) {
          throw new OllamaChatError('protocol_error')
        }
        reasoning += event.thinking
        await publish('reasoning_text.delta', event.thinking)
      }
      if (event.text !== undefined) {
        if (Buffer.byteLength(content + event.text, 'utf8') > MAX_OUTPUT_BYTES) throw new OllamaChatError('protocol_error')
        content += event.text
        await publish('output_text.delta', event.text)
      }
      if (event.toolCalls !== undefined) toolCalls = event.toolCalls
      if (event.done) {
        finishReason = event.finishReason ?? 'other'
        inputTokens = event.inputTokens ?? null
        outputTokens = event.outputTokens ?? null
      }
    }
  } catch (error) {
    // Retain the first failed delivery diagnosis. An incomplete drain still
    // lacks a terminal proof and must not be reported as another model call.
    throw deliveryError ?? error
  }
  await input.terminal()
  if (deliveryError) throw deliveryError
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
