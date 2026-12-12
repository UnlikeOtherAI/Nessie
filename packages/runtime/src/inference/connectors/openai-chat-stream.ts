import type { InvocationUsage, NormalizedFinishReason } from '../types.js'
import { createProviderProtocolCapture, type ProviderProtocolCapture } from '../provider-protocol-capture.js'
import type { ProviderStreamCapture } from './stream-readers.js'
import { normalizeFinishReason, reasoningTextFromOpenAi, usageFromOpenAi } from './openai-chat-protocol.js'
import { readOpenAiEvents } from './openai-sse.js'
import { contentPartsFromOpenAi } from './openai-content-chunks.js'
import {
  finalizeOpenAiToolCalls, isProtocolObject, OpenAiProtocolError, OpenAiStreamProviderError, OpenAiStreamTransportError,
} from './openai-tool-protocol.js'

type ToolFragments = { args: string; id: string; name: string; argumentsPresent: boolean }

const optionalText = (value: unknown): string => {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new OpenAiProtocolError('invalid_chunk')
  return value
}

const identityText = (value: unknown): string => {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new OpenAiProtocolError('missing_tool_identity')
  return value
}

export const collectChatStream = async function* (
  response: Response,
  options: { capture?: ProviderProtocolCapture } = {},
): ProviderStreamCapture {
  const capture = createProviderProtocolCapture(options.capture)
  const toolCalls = new Map<number, ToolFragments>()
  let finishReason: NormalizedFinishReason | undefined
  let usage: InvocationUsage = {}
  let outputText = ''
  let reasoningText = ''
  let fallbackContent = ''
  let done = false
  try {
    for await (const data of readOpenAiEvents(response)) {
      if (data === '[DONE]') { done = true; break }
      let chunk: unknown
      try { chunk = JSON.parse(data) } catch { throw new OpenAiProtocolError('malformed_frame') }
      if (!isProtocolObject(chunk)) throw new OpenAiProtocolError('invalid_chunk')
      if (chunk.usage !== undefined && chunk.usage !== null) usage = usageFromOpenAi(chunk.usage)
      if (chunk.error !== undefined && chunk.error !== null) {
        const { error } = chunk
        if (chunk.choices !== undefined || !isProtocolObject(error) || typeof error.message !== 'string'
          || error.type != null && typeof error.type !== 'string'
          || error.code != null && typeof error.code !== 'string') {
          throw new OpenAiProtocolError('invalid_chunk')
        }
        const code = (error.code ?? error.type) === 'structured_output_failed'
          ? 'structured_output_failed' : 'openai_stream_provider_error'
        throw new OpenAiStreamProviderError(code, usage, finishReason)
      }
      if (chunk.choices === undefined && !chunk.usage) throw new OpenAiProtocolError('invalid_chunk')
      if (chunk.choices !== undefined && (!Array.isArray(chunk.choices) || chunk.choices.length > 1)) {
        throw new OpenAiProtocolError('invalid_chunk')
      }
      const choice: unknown = (chunk.choices as unknown[] | undefined)?.[0]
      if (choice === undefined) continue
      if (!isProtocolObject(choice)) throw new OpenAiProtocolError('invalid_chunk')
      if (choice.finish_reason !== undefined && choice.finish_reason !== null
        && typeof choice.finish_reason !== 'string') throw new OpenAiProtocolError('invalid_chunk')
      const nextFinish = normalizeFinishReason(choice.finish_reason as string | null | undefined)
      if (finishReason && nextFinish && finishReason !== nextFinish) throw new OpenAiProtocolError('invalid_chunk')
      if (choice.delta !== undefined && !isProtocolObject(choice.delta)) throw new OpenAiProtocolError('invalid_chunk')
      const delta = choice.delta as Record<string, unknown> | undefined
      // A string, or Mistral's list of text and thinking chunks; a thinking
      // chunk continues across frames as further thinking chunks.
      const content = contentPartsFromOpenAi(delta?.content)
      const text = content.text
      const reasoning = reasoningTextFromOpenAi({ reasoning_content: optionalText(delta?.reasoning_content),
        reasoning: optionalText(delta?.reasoning) }) || content.reasoning
      const calls = delta?.tool_calls
      if (calls !== undefined && !Array.isArray(calls)) throw new OpenAiProtocolError('invalid_tool_call')
      if (finishReason && (text || reasoning || Array.isArray(calls) && calls.length)) {
        throw new OpenAiProtocolError('invalid_chunk')
      }
      if (reasoning) { reasoningText += reasoning; yield { type: 'reasoning_text.delta', text: reasoning } }
      if (text) { outputText += text; yield { type: 'output_text.delta', text } }
      for (const call of calls as unknown[] | undefined ?? []) {
        if (!isProtocolObject(call) || !Number.isSafeInteger(call.index) || Number(call.index) < 0) {
          throw new OpenAiProtocolError('invalid_tool_call')
        }
        if (call.type !== undefined && call.type !== 'function') throw new OpenAiProtocolError('invalid_tool_call')
        if (call.function !== undefined && !isProtocolObject(call.function)) {
          throw new OpenAiProtocolError('invalid_tool_call')
        }
        const index = Number(call.index)
        const existing = toolCalls.get(index) ?? { args: '', id: '', name: '', argumentsPresent: false }
        const fn = call.function as Record<string, unknown> | undefined
        const id = identityText(call.id)
        const name = identityText(fn?.name)
        if (id && existing.id && id !== existing.id || name && existing.name && name !== existing.name) {
          throw new OpenAiProtocolError('invalid_tool_call')
        }
        if (id) existing.id = id
        if (name) existing.name = name
        const argumentsPresent = fn !== undefined && Object.hasOwn(fn, 'arguments')
        capture.fragment({ index, idPresent: Boolean(existing.id), name: existing.name,
          argumentsPresent, argument: fn?.arguments })
        if (argumentsPresent && typeof fn?.arguments !== 'string') {
          throw new OpenAiProtocolError('invalid_tool_arguments')
        }
        if (argumentsPresent) existing.argumentsPresent = true
        const fragment = typeof fn?.arguments === 'string' ? fn.arguments : ''
        toolCalls.set(index, existing)
        if (fragment) {
          existing.args += fragment
          yield { type: 'tool_call.delta', id: existing.id, index, text: fragment, toolName: existing.name }
        }
      }
      if (choice.message !== undefined && !isProtocolObject(choice.message)) {
        throw new OpenAiProtocolError('invalid_chunk')
      }
      if (isProtocolObject(choice.message)) {
        fallbackContent = contentPartsFromOpenAi(choice.message.content).text || fallbackContent
      }
      if (nextFinish) finishReason = nextFinish
    }
    const finalized = finalizeOpenAiToolCalls(Array.from(toolCalls.entries())
      .sort(([left], [right]) => left - right)
      .map(([, call]) => ({ ...call, args: call.argumentsPresent ? call.args : undefined })), finishReason, done)
    // EOF is not a Chat Completions terminator, even when all visible text or usage arrived.
    if (!done || !finishReason) throw new OpenAiProtocolError('incomplete_stream')
    if (!outputText && fallbackContent) {
      outputText = fallbackContent
      yield { type: 'output_text.delta', text: fallbackContent }
    }
    capture.terminal({ transport: 'stream', done, finishReason, usage: { ...usage }, outcome: 'complete' })
    return { finishReason, outputText, reasoningText, toolCalls: finalized, usage }
  } catch (error) {
    const failure = error instanceof OpenAiProtocolError || error instanceof OpenAiStreamProviderError
      ? error : new OpenAiStreamTransportError(usage, finishReason)
    if (failure instanceof OpenAiProtocolError) { failure.usage = { ...usage }; failure.finishReason = finishReason }
    const incompleteTransport = !done && failure instanceof OpenAiProtocolError
      && (failure.code === 'incomplete_stream' || failure.code === 'incomplete_tool_call')
    capture.terminal({ transport: 'stream', done, finishReason, usage: { ...usage },
      outcome: incompleteTransport ? 'incomplete_transport'
        : failure instanceof OpenAiProtocolError ? 'protocol_error'
          : failure instanceof OpenAiStreamProviderError ? 'provider_error' : 'transport_error',
      errorCode: failure instanceof OpenAiProtocolError ? failure.code : failure.providerCode })
    throw failure
  }
}
