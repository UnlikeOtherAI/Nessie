import type { ProviderMessage, ToolSchemaDescriptor } from '../types.js'

type CacheControl = { cache_control?: { type: 'ephemeral' } }
type AnthropicTextBlock = { type: 'text'; text: string } & CacheControl
type AnthropicBlock = AnthropicTextBlock
  | ({ type: 'thinking'; thinking: string } & CacheControl)
  | ({ type: 'tool_use'; id: string; name: string; input: Record<string, unknown> } & CacheControl)
  | ({ type: 'tool_result'; tool_use_id: string; content: string } & CacheControl)
type AnthropicSystem = string | AnthropicTextBlock[]
export type AnthropicPayloadMessage = {
  role: 'user' | 'assistant'
  content: string | AnthropicBlock[]
}

const blocks = (content: AnthropicPayloadMessage['content']): AnthropicBlock[] =>
  typeof content === 'string' ? [{ type: 'text', text: content }] : content

const messageContent = (message: ProviderMessage, replayReasoning: boolean): AnthropicPayloadMessage['content'] => {
  if (message.role === 'tool') {
    return [{ type: 'tool_result', tool_use_id: message.toolCallId, content: message.content }]
  }
  if (message.role === 'system') return `<system_instruction>\n${message.content}\n</system_instruction>`
  if (message.role !== 'assistant') return message.content
  const content: AnthropicBlock[] = []
  // Unsigned reasoning replay is opt-in for connectors that accept it (Kimi).
  // Claude omits it because a stored text block has no valid thinking signature.
  if (replayReasoning && message.reasoning) content.push({ type: 'thinking', thinking: message.reasoning })
  if (message.content) content.push({ type: 'text', text: message.content })
  for (const call of message.toolCalls ?? []) {
    content.push({ type: 'tool_use', id: call.toolCallId, name: call.toolName, input: call.arguments })
  }
  return content.length === 1 && content[0]?.type === 'text' ? content[0].text : content
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

const mergeBranchProperty = (
  existing: unknown,
  incoming: unknown,
): Record<string, unknown> => {
  const prev = asRecord(existing)
  const next = asRecord(incoming)
  if (!prev) return next ? { ...next } : {}
  if (!next) return { ...prev }
  const prevValues = typeof prev.const === 'string'
    ? [prev.const]
    : Array.isArray(prev.enum) && prev.enum.every((v) => typeof v === 'string') ? prev.enum as string[] : null
  const nextValues = typeof next.const === 'string'
    ? [next.const]
    : Array.isArray(next.enum) && next.enum.every((v) => typeof v === 'string') ? next.enum as string[] : null
  if (prevValues && nextValues) {
    const merged = Array.from(new Set([...prevValues, ...nextValues]))
    const rest = { ...prev }
    delete rest.const
    return { ...rest, type: typeof prev.type === 'string' ? prev.type : 'string', enum: merged }
  }
  if (prev.type && next.type && prev.type !== next.type) return {}
  return { ...prev }
}

/**
 * Anthropic's Messages API rejects `oneOf`, `allOf`, and `anyOf` at the root
 * of a tool's `input_schema`. Preserve all properties and shared requirements
 * while stripping root-level combinators so Claude accepts executor, coding-
 * session, and external MCP tool schemas without altering canonical schemas.
 */
export const sanitizeAnthropicToolSchema = (
  schema: Record<string, unknown>,
): Record<string, unknown> => {
  if (!('oneOf' in schema) && !('anyOf' in schema) && !('allOf' in schema)) return schema
  const { oneOf, anyOf, allOf, ...rest } = schema
  const properties: Record<string, unknown> = { ...(asRecord(rest.properties) ?? {}) }
  const required = new Set<string>(
    Array.isArray(rest.required) ? rest.required.filter((item): item is string => typeof item === 'string') : [],
  )
  const mergeVariantProperties = (variant: Record<string, unknown>) => {
    const variantProps = asRecord(variant.properties)
    if (!variantProps) return
    for (const [key, value] of Object.entries(variantProps)) {
      properties[key] = key in properties ? mergeBranchProperty(properties[key], value) : value
    }
  }
  if (Array.isArray(allOf)) {
    for (const entry of allOf) {
      const variant = asRecord(entry)
      if (!variant) continue
      mergeVariantProperties(variant)
      if (Array.isArray(variant.required)) {
        for (const field of variant.required) {
          if (typeof field === 'string') required.add(field)
        }
      }
    }
  }
  for (const group of [oneOf, anyOf]) {
    if (!Array.isArray(group) || group.length === 0) continue
    const variants = group.map(asRecord).filter((v): v is Record<string, unknown> => v !== null)
    for (const variant of variants) mergeVariantProperties(variant)
    if (variants.length > 0 && variants.every((v) => Array.isArray(v.required))) {
      const firstReq = (variants[0]!.required as unknown[]).filter((f): f is string => typeof f === 'string')
      for (const field of firstReq) {
        if (variants.every((v) => (v.required as unknown[]).includes(field))) required.add(field)
      }
    }
  }
  return {
    ...rest,
    type: typeof rest.type === 'string' ? rest.type : 'object',
    properties,
    ...(required.size > 0 ? { required: Array.from(required) } : {}),
  }
}

// Only leading system entries belong in the top-level system prompt. Later
// application instructions stay after the answer they are correcting.
// Native calls/results retain their IDs and block ordering across tool rounds.
//
// With `cache`, three breakpoints: the stable first system block, the last
// block before the first later system entry, and the final message. The
// middle one is the end of the conversation a run opens with — what follows it
// is that run's own context, which the next run replaces — so the next run
// reads the conversation back from the cache and pays only for what is new.
export const toAnthropicPayload = (
  messages: ProviderMessage[],
  tools?: ToolSchemaDescriptor[],
  opts?: { cache?: boolean; replayReasoning?: boolean },
): {
  system?: AnthropicSystem
  messages: AnthropicPayloadMessage[]
  tools?: Array<{ name: string; description: string; input_schema: Record<string, unknown> }>
} => {
  const systemParts: string[] = []
  const out: AnthropicPayloadMessage[] = []
  let boundary: AnthropicBlock | undefined
  let boundarySought = opts?.cache === true
  for (const message of messages) {
    if (message.role === 'system' && out.length === 0) {
      systemParts.push(message.content)
      continue
    }
    if (boundarySought && message.role === 'system') {
      boundarySought = false
      const before = out.at(-1)
      if (before) {
        // Blocks, so what is merged in after this point cannot join its text.
        before.content = blocks(before.content)
        boundary = [...before.content].reverse().find((block) => block.type !== 'thinking')
      }
    }
    const role = message.role === 'assistant' ? 'assistant' : 'user'
    const content = messageContent(message, opts?.replayReasoning === true)
    if (content.length === 0) continue
    const last = out.at(-1)
    if (last?.role === role) {
      last.content = typeof last.content === 'string' && typeof content === 'string'
        ? `${last.content}\n\n${content}` : [...blocks(last.content), ...blocks(content)]
    } else {
      out.push({ role, content })
    }
  }
  if (out[0] && out[0].role !== 'user') out.unshift({ role: 'user', content: '(continue)' })

  let system: AnthropicSystem | undefined = systemParts.length ? systemParts.join('\n\n') : undefined
  if (opts?.cache) {
    // Cache only the stable first system block; later context is volatile.
    system = systemParts.length ? systemParts.map((text, index) => ({
      type: 'text', text, ...(index === 0 ? { cache_control: { type: 'ephemeral' as const } } : {}),
    })) : undefined
    if (boundary) boundary.cache_control = { type: 'ephemeral' }
    const tail = out.at(-1)
    if (tail) {
      tail.content = blocks(tail.content)
      const last = tail.content.at(-1)
      if (last && last.type !== 'thinking') last.cache_control = { type: 'ephemeral' }
    }
  }
  return {
    system, messages: out,
    ...(tools?.length ? { tools: tools.map((tool) => ({
      name: tool.toolName, description: tool.description, input_schema: sanitizeAnthropicToolSchema(tool.inputSchema),
    })) } : {}),
  }
}
