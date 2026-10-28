import type { InvocationUsage, NormalizedFinishReason, ProviderToolCall } from '../types.js'

export type OpenAiProtocolErrorCode = 'malformed_frame' | 'invalid_chunk' | 'invalid_tool_call'
  | 'missing_tool_identity' | 'invalid_tool_arguments' | 'incomplete_tool_call' | 'invalid_usage'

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
