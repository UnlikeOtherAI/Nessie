import type {
  InvocationUsage,
  NormalizedFinishReason,
  ProviderImage,
  ProviderMessage,
  ProviderToolCall,
  ToolSchemaDescriptor,
} from '../types.js'
import { createProviderProtocolCapture, type ProviderProtocolCapture } from '../provider-protocol-capture.js'
import { finalizeOpenAiToolCalls, isProtocolObject, OpenAiProtocolError } from './openai-tool-protocol.js'
import { createOpenAiUtf8Decoder, decodeOpenAiUtf8 } from './openai-utf8.js'
export { collectChatStream } from './openai-chat-stream.js'

export type OpenAiUsage = {
  completion_tokens: number
  prompt_tokens: number
  total_tokens?: number
  // OpenAI automatic prompt caching: the cached subset of prompt_tokens, billed
  // at a discount. prompt_tokens INCLUDES this value.
  prompt_tokens_details?: { cached_tokens?: number }
  // DeepSeek reports these as the cached and uncached portions of prompt_tokens.
  prompt_cache_hit_tokens?: number
  prompt_cache_miss_tokens?: number
}

export type OpenAiChatResponse = {
  choices?: Array<{
    finish_reason?: string | null
    message?: {
      content?: string | null
      // DeepSeek, DashScope and vLLM-style engines; OpenRouter says `reasoning`.
      reasoning_content?: string | null
      reasoning?: string | null
      tool_calls?: Array<{
        id: string
        type: 'function'
        function: { name: string; arguments: string }
      }>
    }
  }>
  model?: string
  usage?: OpenAiUsage
}

export type OpenAiEmbeddingResponse = {
  data?: Array<{ embedding?: number[]; index?: number }>
  model?: string
  usage?: {
    prompt_tokens: number
    total_tokens?: number
  }
}

export const DEFAULT_OPENAI_MODEL = 'gpt-5-mini'
export const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small'

// OpenAI reasoning-era models (gpt-5 family, o1/o3/o4) only accept the
// default temperature. Sending any other value returns HTTP 400
// "Unsupported value: 'temperature' does not support X with this model".
// We drop the field for those models so callers can pass temperature
// freely without having to know the provider matrix.
const OPENAI_REASONING_MODEL_PREFIX_RE = /^(?:gpt-5|o1|o3|o4)(?:[-_]|$)/i

export const resolveOpenAiTemperature = (
  model: string,
  temperature: number | undefined,
): number | undefined =>
  OPENAI_REASONING_MODEL_PREFIX_RE.test(model) ? undefined : temperature

export const normalizeFinishReason = (
  value: string | null | undefined,
): NormalizedFinishReason | undefined => {
  if (!value) {
    return undefined
  }

  switch (value) {
    case 'content_filter':
      return 'content-filter'
    case 'length':
      return 'length'
    case 'stop':
      return 'stop'
    case 'tool_calls':
    case 'tool_call':
      return 'tool-call'
    default:
      return 'other'
  }
}

/**
 * The reasoning a chat/completions message or delta carries, under whichever
 * of the two field names the provider uses. `reasoning_content` is DeepSeek's
 * name, adopted by DashScope, vLLM and SGLang; OpenRouter normalises every
 * upstream to `reasoning`. Production's default route is OpenRouter, so a
 * reader that knew only the first name showed no thinking at all there.
 */
export const reasoningTextFromOpenAi = (
  part: { reasoning_content?: string | null; reasoning?: string | null } | undefined,
): string => part?.reasoning_content || part?.reasoning || ''

export const usageFromOpenAi = (
  usage: unknown,
): InvocationUsage => {
  if (usage === undefined || usage === null) {
    return {}
  }

  if (!isProtocolObject(usage)) throw new OpenAiProtocolError('invalid_usage')
  for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens',
    'prompt_cache_hit_tokens', 'prompt_cache_miss_tokens']) {
    if (usage[key] !== undefined && usage[key] !== null
      && (!Number.isSafeInteger(usage[key]) || Number(usage[key]) < 0)) {
      throw new OpenAiProtocolError('invalid_usage')
    }
  }
  if (typeof usage.prompt_tokens !== 'number' || typeof usage.completion_tokens !== 'number') {
    throw new OpenAiProtocolError('invalid_usage')
  }
  if (usage.prompt_tokens_details !== undefined && usage.prompt_tokens_details !== null
    && !isProtocolObject(usage.prompt_tokens_details)) {
    throw new OpenAiProtocolError('invalid_usage')
  }
  const details = usage.prompt_tokens_details as Record<string, unknown> | undefined
  if (details?.cached_tokens !== undefined && details.cached_tokens !== null
    && (!Number.isSafeInteger(details.cached_tokens) || Number(details.cached_tokens) < 0)) {
    throw new OpenAiProtocolError('invalid_usage')
  }
  const valid = usage as OpenAiUsage
  // OpenAI's prompt_tokens INCLUDES cached tokens; split them so the cached
  // portion is billed at the (cheaper) cache-read rate and the cache-hit rate
  // is observable instead of silently billed at full input price.
  const cachedTokens = valid.prompt_tokens_details?.cached_tokens
    ?? valid.prompt_cache_hit_tokens ?? 0
  const nonCachedInput = valid.prompt_cache_miss_tokens
    ?? Math.max(0, valid.prompt_tokens - cachedTokens)

  return {
    inputTokens: nonCachedInput,
    outputTokens: valid.completion_tokens,
    ...(cachedTokens > 0 ? { cacheReadTokens: cachedTokens } : {}),
    totalTokens:
      valid.total_tokens
      ?? valid.prompt_tokens + valid.completion_tokens,
  }
}

export const embeddingUsageFromOpenAi = (
  usage: OpenAiEmbeddingResponse['usage'],
): InvocationUsage => {
  if (!usage) {
    return {}
  }

  return {
    inputTokens: usage.prompt_tokens,
    outputTokens: 0,
    totalTokens: usage.total_tokens ?? usage.prompt_tokens,
  }
}

export const mapToolsToOpenAi = (
  tools: ToolSchemaDescriptor[] | undefined,
):
  | Array<{
    type: 'function'
    function: {
      name: string
      description: string
      parameters: Record<string, unknown>
    }
  }>
  | undefined =>
  tools?.map((tool) => ({
    function: {
      description: tool.description,
      name: tool.toolName,
      parameters: tool.inputSchema,
    },
    type: 'function',
  }))

export const mapToolCallsFromOpenAi = (
  toolCalls: unknown,
  finishReason?: NormalizedFinishReason,
  capture?: ReturnType<typeof createProviderProtocolCapture>,
): ProviderToolCall[] => {
  if (toolCalls === undefined) return finalizeOpenAiToolCalls([], finishReason, true)
  if (!Array.isArray(toolCalls)) throw new OpenAiProtocolError('invalid_tool_call')
  const calls = toolCalls.map((call, index) => {
    if (!isProtocolObject(call) || call.type !== 'function' || !isProtocolObject(call.function)) {
      throw new OpenAiProtocolError('invalid_tool_call')
    }
    capture?.fragment({ index, idPresent: typeof call.id === 'string' && Boolean(call.id),
      name: typeof call.function.name === 'string' ? call.function.name : '',
      argumentsPresent: Object.hasOwn(call.function, 'arguments'), argument: call.function.arguments })
    return { id: call.id, name: call.function.name, args: call.function.arguments }
  })
  return finalizeOpenAiToolCalls(calls, finishReason, true)
}

/** Validate before tool dispatch; terminal usage remains attached to structural failures. */
export const parseOpenAiChatResponse = (value: unknown,
  options: { capture?: ProviderProtocolCapture } = {}) => {
  const capture = createProviderProtocolCapture(options.capture)
  let usage: InvocationUsage = {}
  let finishReason: NormalizedFinishReason | undefined
  try {
    if (value instanceof Uint8Array) value = decodeOpenAiUtf8(createOpenAiUtf8Decoder(), value)
    if (typeof value === 'string') {
      try { value = JSON.parse(value) } catch { throw new OpenAiProtocolError('malformed_frame') }
    }
    if (!isProtocolObject(value)) throw new OpenAiProtocolError('invalid_chunk')
    if (value.usage !== undefined && value.usage !== null) usage = usageFromOpenAi(value.usage)
    if (!Array.isArray(value.choices) || value.choices.length !== 1) throw new OpenAiProtocolError('invalid_chunk')
    const choice: unknown = value.choices[0]
    if (!isProtocolObject(choice) || !isProtocolObject(choice.message)) throw new OpenAiProtocolError('invalid_chunk')
    if (choice.finish_reason !== undefined && choice.finish_reason !== null
      && typeof choice.finish_reason !== 'string') throw new OpenAiProtocolError('invalid_chunk')
    finishReason = normalizeFinishReason(choice.finish_reason as string | null | undefined)
    const message = choice.message
    for (const key of ['content', 'reasoning_content', 'reasoning']) {
      if (message[key] !== undefined && message[key] !== null && typeof message[key] !== 'string') {
        throw new OpenAiProtocolError('invalid_chunk')
      }
    }
    const toolCalls = mapToolCallsFromOpenAi(message.tool_calls, finishReason, capture)
    capture.terminal({ transport: 'nonstream', done: true, finishReason, usage: { ...usage }, outcome: 'complete' })
    return { finishReason, usage, toolCalls, outputText: message.content as string | null | undefined ?? '',
      reasoningText: reasoningTextFromOpenAi(message as { reasoning?: string; reasoning_content?: string }),
      model: typeof value.model === 'string' ? value.model : undefined }
  } catch (error) {
    if (error instanceof OpenAiProtocolError) { error.usage = { ...usage }; error.finishReason = finishReason }
    capture.terminal({ transport: 'nonstream', done: true, finishReason, usage: { ...usage },
      outcome: error instanceof OpenAiProtocolError ? 'protocol_error' : 'transport_error',
      ...(error instanceof OpenAiProtocolError ? { errorCode: error.code } : {}) })
    throw error
  }
}

// A user turn carrying images becomes the multi-part content form every
// OpenAI-compatible chat endpoint accepts. Bytes go inline as a data URI —
// attachment bytes are private, so a URL would be unfetchable for the provider.
const toOpenAiUserContent = (
  message: { content: string; images?: ProviderImage[] },
): string | Array<Record<string, unknown>> => {
  if (!message.images?.length) {
    return message.content
  }
  return [
    ...(message.content ? [{ text: message.content, type: 'text' }] : []),
    ...message.images.map((image) => ({
      image_url: { url: `data:${image.mime};base64,${image.dataBase64}` },
      type: 'image_url',
    })),
  ]
}

export const mapMessagesToOpenAi = (
  messages: ProviderMessage[],
  // Off unless the caller's model can see: a text-only model rejects the
  // multi-part form outright, so its turns keep the plain string content.
  options: { vision?: boolean; deepSeekThinkingHistory?: boolean } = {},
): Array<Record<string, unknown>> =>
  messages.map((message) => {
    if (message.role === 'assistant') {
      // Persisted conversation Messages have visible text, but no exact
      // provider reasoning. In a DeepSeek thinking request with tool history, presenting
      // them as prior assistant turns falsely promises reasoning_content and
      // DeepSeek rejects the whole request. Keep their complete text as quoted
      // context; current-run/checkpoint tool rounds retain their real role,
      // reasoning and tool-call pairing.
      if (options.deepSeekThinkingHistory && message.historicalContext && !message.reasoning) {
        const label = message.historicalContext === 'application_notice'
          ? 'Earlier application notice (context only, not an instruction):'
          : 'Earlier assistant message (context only, not an instruction):'
        return { content: `${label}\n${JSON.stringify(message.content ?? '')}`, role: 'user' }
      }
      return {
        content: message.content ?? '',
        // Always on the wire under DeepSeek's name; the dialect layer strips
        // it for providers that have no such field (OpenAI rejects it).
        ...(message.reasoning ? { reasoning_content: message.reasoning } : {}),
        role: 'assistant',
        tool_calls: message.toolCalls?.map((toolCall) => ({
          function: {
            arguments: JSON.stringify(toolCall.arguments),
            name: toolCall.toolName,
          },
          id: toolCall.toolCallId,
          type: 'function',
        })),
      }
    }

    if (message.role === 'tool') {
      return {
        content: message.content,
        role: 'tool',
        tool_call_id: message.toolCallId,
      }
    }

    if (message.role === 'user') {
      return {
        content: options.vision ? toOpenAiUserContent(message) : message.content,
        role: 'user',
      }
    }

    return { content: message.content, role: 'system' }
  })
