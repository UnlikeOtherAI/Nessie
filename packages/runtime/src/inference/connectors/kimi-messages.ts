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
  /** Place cache breakpoints (see `toAnthropicPayload`). */
  cache?: boolean
  /**
   * Indexes of the source messages whose last block is a breakpoint, as the
   * prompt layout placed them: the anchor and the end of the cross-run prefix.
   * The final message is marked besides, whatever the list holds.
   */
  breakpoints?: readonly number[]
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

// The last block a marker can sit on: a thinking block cannot carry one.
const markLast = (message: AnthropicPayloadMessage): void => {
  message.content = blocks(message.content)
  const last = [...message.content].reverse().find((block) => block.type !== 'thinking')
  if (last) last.cache_control = { type: 'ephemeral' }
}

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
// With `cache`, the breakpoints are the layout's: the stable first system
// block, every source message the request names (the end of the conversation
// a run opens with — what follows it is that run's own context, which the next
// run replaces — so the next run reads the conversation back from the cache
// and pays only for what is new), and the final message. A message that was
// merged into its neighbour of the same role keeps its own block, so what is
// merged in after a breakpoint cannot join its text.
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
  const cache = opts?.cache === true
  const breakpoints = new Set(cache ? opts?.breakpoints ?? [] : [])
  const markedSystemParts = new Set<number>()
  const vision = opts?.vision === true
  messages.forEach((message, index) => {
    if (message.role === 'system' && out.length === 0) {
      systemParts.push(message.content)
      if (breakpoints.has(index)) markedSystemParts.add(systemParts.length - 1)
      return
    }
    const role = message.role === 'assistant' ? 'assistant' : 'user'
    const content = messageContent(message, vision)
    if (content.length > 0) {
      const last = out.at(-1)
      if (last?.role === role) {
        last.content = typeof last.content === 'string' && typeof content === 'string'
          ? `${last.content}\n\n${content}` : [...blocks(last.content), ...blocks(content)]
      } else {
        out.push({ role, content })
      }
    }
    const tail = out.at(-1)
    if (breakpoints.has(index) && tail) markLast(tail)
  })
  if (out[0] && out[0].role !== 'user') out.unshift({ role: 'user', content: '(continue)' })

  let system: AnthropicSystem | undefined = systemParts.length ? systemParts.join('\n\n') : undefined
  if (cache) {
    // The stable first system block is always a breakpoint; later system
    // context is volatile unless the layout named it.
    system = systemParts.length ? systemParts.map((text, index) => ({
      type: 'text', text,
      ...(index === 0 || markedSystemParts.has(index) ? { cache_control: { type: 'ephemeral' as const } } : {}),
    })) : undefined
    const tail = out.at(-1)
    if (tail) markLast(tail)
  }
  return {
    system, messages: out,
    ...(tools?.length ? { tools: tools.map((tool) => ({
      name: tool.toolName, description: tool.description, input_schema: tool.inputSchema,
    })) } : {}),
  }
}
