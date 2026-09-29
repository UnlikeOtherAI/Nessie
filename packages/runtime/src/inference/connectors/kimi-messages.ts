import type { ProviderImage, ProviderMessage, ToolSchemaDescriptor } from '../types.js'

type CacheControl = { cache_control?: { type: 'ephemeral' } }
type AnthropicTextBlock = { type: 'text'; text: string } & CacheControl
type AnthropicImageBlock = {
  type: 'image'
  source: { type: 'base64'; media_type: string; data: string }
} & CacheControl
type AnthropicBlock = AnthropicTextBlock
  | AnthropicImageBlock
  | ({ type: 'thinking'; thinking: string } & CacheControl)
  | ({ type: 'tool_use'; id: string; name: string; input: Record<string, unknown> } & CacheControl)
  | ({ type: 'tool_result'; tool_use_id: string; content: string } & CacheControl)
type AnthropicSystem = string | AnthropicTextBlock[]
export type AnthropicPayloadMessage = {
  role: 'user' | 'assistant'
  content: string | AnthropicBlock[]
}

export type AnthropicPayloadOptions = {
  /** Place the three cache breakpoints (see `toAnthropicPayload`). */
  cache?: boolean
  /**
   * Carry a user turn's images as base64 image blocks. Off for a text-only
   * endpoint (Kimi's coding lane), whose turns stay plain strings.
   */
  vision?: boolean
}

const blocks = (content: AnthropicPayloadMessage['content']): AnthropicBlock[] =>
  typeof content === 'string' ? [{ type: 'text', text: content }] : content

const imageBlock = (image: ProviderImage): AnthropicImageBlock => ({
  source: { data: image.dataBase64, media_type: image.mime, type: 'base64' },
  type: 'image',
})

const messageContent = (
  message: ProviderMessage,
  vision: boolean,
): AnthropicPayloadMessage['content'] => {
  if (message.role === 'tool') {
    return [{ type: 'tool_result', tool_use_id: message.toolCallId, content: message.content }]
  }
  if (message.role === 'system') return `<system_instruction>\n${message.content}\n</system_instruction>`
  if (message.role === 'user') {
    if (!vision || !message.images?.length) return message.content
    // The text first, then the pictures: the turn's words name what was sent,
    // and an empty text block is refused by the protocol, so it is left out.
    return [
      ...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
      ...message.images.map(imageBlock),
    ]
  }
  const content: AnthropicBlock[] = []
  // Kimi accepts its reasoning text without a signature on replay. Keep it
  // before the native call, using the same checkpointed field as DeepSeek.
  if (message.reasoning) content.push({ type: 'thinking', thinking: message.reasoning })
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
  opts?: AnthropicPayloadOptions,
): {
  system?: AnthropicSystem
  messages: AnthropicPayloadMessage[]
  tools?: Array<{ name: string; description: string; input_schema: Record<string, unknown> }>
} => {
  const systemParts: string[] = []
  const out: AnthropicPayloadMessage[] = []
  let boundary: AnthropicBlock | undefined
  let boundarySought = opts?.cache === true
  const vision = opts?.vision === true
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
    const content = messageContent(message, vision)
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
