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
      name: tool.toolName, description: tool.description, input_schema: tool.inputSchema,
    })) } : {}),
  }
}
