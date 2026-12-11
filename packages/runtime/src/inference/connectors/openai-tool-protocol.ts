import type { InvocationUsage, NormalizedFinishReason, ProviderToolCall } from '../types.js'

export type OpenAiProtocolErrorCode = 'malformed_frame' | 'invalid_chunk' | 'invalid_tool_call'
  | 'missing_tool_identity' | 'invalid_tool_arguments' | 'incomplete_tool_call' | 'incomplete_stream' | 'invalid_usage'

/** Protocol failures carry structural facts and received usage, never provider payload text. */
export class OpenAiProtocolError extends Error {
  readonly providerCode: string
  usage: InvocationUsage = {}
  finishReason?: NormalizedFinishReason

  constructor(readonly code: OpenAiProtocolErrorCode) {
    super(`Provider chat protocol failed: ${code}`)
    this.name = 'OpenAiProtocolError'
    this.providerCode = `openai_protocol_${code}`
  }
}

/** A read failure is transport evidence; untrusted foreign errors are neither mutated nor copied into receipts. */
export class OpenAiStreamTransportError extends Error {
  readonly providerCode = 'openai_transport_interrupted'
  readonly usage: InvocationUsage

  constructor(usage: InvocationUsage, readonly finishReason: NormalizedFinishReason | undefined) {
    super('Provider chat stream interrupted')
    this.name = 'OpenAiStreamTransportError'
    this.usage = { ...usage }
  }
}

/** A provider can refuse a request after sending the stream's HTTP headers. */
export class OpenAiStreamProviderError extends Error {
  readonly usage: InvocationUsage

  constructor(
    readonly providerCode: 'structured_output_failed' | 'openai_stream_provider_error',
    usage: InvocationUsage,
    readonly finishReason: NormalizedFinishReason | undefined,
  ) {
    super('Provider returned an error in the chat stream')
    this.name = 'OpenAiStreamProviderError'
    this.usage = { ...usage }
  }
}

export const isProtocolObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const parseToolArguments = (raw: unknown): Record<string, unknown> => {
  if (typeof raw !== 'string' || raw.trim() === '') throw new OpenAiProtocolError('invalid_tool_arguments')
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { throw new OpenAiProtocolError('invalid_tool_arguments') }
  if (!isProtocolObject(parsed)) throw new OpenAiProtocolError('invalid_tool_arguments')
  return parsed
}

export const finalizeOpenAiToolCalls = (calls: Array<{ args: unknown; id: unknown; name: unknown }>,
  finishReason: NormalizedFinishReason | undefined, completed: boolean): ProviderToolCall[] => {
  if (finishReason === 'tool-call' && calls.length === 0) throw new OpenAiProtocolError('incomplete_tool_call')
  if (calls.length && (!completed || finishReason !== 'tool-call')) {
    throw new OpenAiProtocolError('incomplete_tool_call')
  }
  const seenIds = new Set<string>()
  return calls.map(call => {
    if (typeof call.id !== 'string' || !call.id.trim() || typeof call.name !== 'string' || !call.name.trim()) {
      throw new OpenAiProtocolError('missing_tool_identity')
    }
    if (seenIds.has(call.id)) throw new OpenAiProtocolError('invalid_tool_call')
    seenIds.add(call.id)
    return { toolCallId: call.id, toolName: call.name, arguments: parseToolArguments(call.args) }
  })
}
