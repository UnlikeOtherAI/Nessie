import { isProtocolObject, OpenAiProtocolError } from './openai-tool-protocol.js'

/**
 * A chat/completions `content` value split into answer text and reasoning.
 *
 * Every OpenAI-shaped provider sends `content` as a string. Mistral, with
 * reasoning on, sends a list of chunks instead — `{ type: 'text', text }` and
 * `{ type: 'thinking', thinking: [{ type: 'text', text }] }` — on the message
 * and on each streamed delta alike ("Do not strip ThinkChunk…",
 * https://docs.mistral.ai/capabilities/reasoning/). Reading the shape is a
 * structural fact, so the one reader accepts both on every dialect. An
 * unknown chunk type is a protocol error rather than text silently dropped.
 */
export type ContentParts = { text: string; reasoning: string }

const thinkingText = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) throw new OpenAiProtocolError('invalid_chunk')
  return value.map((part: unknown) => {
    if (!isProtocolObject(part) || part.type !== 'text' || typeof part.text !== 'string') {
      throw new OpenAiProtocolError('invalid_chunk')
    }
    return part.text
  }).join('')
}

export const contentPartsFromOpenAi = (value: unknown): ContentParts => {
  if (value === undefined || value === null) return { text: '', reasoning: '' }
  if (typeof value === 'string') return { text: value, reasoning: '' }
  if (!Array.isArray(value)) throw new OpenAiProtocolError('invalid_chunk')
  let text = ''
  let reasoning = ''
  for (const chunk of value as unknown[]) {
    if (!isProtocolObject(chunk)) throw new OpenAiProtocolError('invalid_chunk')
    if (chunk.type === 'text' && typeof chunk.text === 'string') text += chunk.text
    else if (chunk.type === 'thinking') reasoning += thinkingText(chunk.thinking)
    else throw new OpenAiProtocolError('invalid_chunk')
  }
  return { text, reasoning }
}

/** The answer text of a message or delta, whichever `content` shape it uses. */
export const contentTextFromOpenAi = (
  part: { content?: unknown } | undefined,
): string => contentPartsFromOpenAi(part?.content).text
