import { OpenAiProtocolError } from './openai-tool-protocol.js'
import { registerStreamReaderCleanup, releaseStreamReader } from './stream-readers.js'
import { createOpenAiUtf8Decoder, decodeOpenAiUtf8 } from './openai-utf8.js'

/** SSE framing is distinct from JSON decoding: comments and named pings are not malformed JSON. */
export const readOpenAiEvents = async function* (response: Response): AsyncGenerator<string> {
  if (!response.body) throw new OpenAiProtocolError('invalid_chunk')
  const reader = response.body.getReader()
  const cleanup = registerStreamReaderCleanup(reader)
  const decoder = createOpenAiUtf8Decoder()
  let buffer = ''
  let event = ''
  let data: string[] = []
  let skipLf = false
  const dispatch = (): string | undefined => {
    const payload = data.join('\n')
    const hasData = data.length > 0
    data = []
    const eventName = event
    event = ''
    if (eventName === 'ping') {
      if (!hasData || payload === '' || payload === '{"type":"ping"}') return undefined
      throw new OpenAiProtocolError('invalid_chunk')
    }
    if (!hasData) return undefined
    if (eventName && eventName !== 'message') throw new OpenAiProtocolError('invalid_chunk')
    return payload
  }
  const line = (value: string): string | undefined => {
    if (value === '') return dispatch()
    if (value.startsWith(':')) return undefined
    const colon = value.indexOf(':')
    const field = colon < 0 ? value : value.slice(0, colon)
    let content = colon < 0 ? '' : value.slice(colon + 1)
    if (content.startsWith(' ')) content = content.slice(1)
    if (field === 'data') data.push(content)
    else if (field === 'event') event = content
    // SSE id/retry and unknown fields have no chat payload.
    return undefined
  }
  const consumeText = function* (text: string, final = false): Generator<string> {
    if (text && skipLf) {
      skipLf = false
      if (text.startsWith('\n')) text = text.slice(1)
    }
    buffer += text
    let start = 0
    for (let i = 0; i < buffer.length; i += 1) {
      if (buffer[i] !== '\r' && buffer[i] !== '\n') continue
      const payload = line(buffer.slice(start, i))
      if (payload !== undefined) yield payload
      if (buffer[i] === '\r') {
        if (buffer[i + 1] === '\n') i += 1
        else if (i === buffer.length - 1) skipLf = true
      }
      start = i + 1
    }
    buffer = buffer.slice(start)
    if (!final) return
    // Some gateways omit the final newline; preserve terminal usage there.
    if (buffer) {
      const payload = line(buffer)
      if (payload !== undefined) yield payload
    }
    const payload = dispatch()
    if (payload !== undefined) yield payload
  }
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) { yield* consumeText(decodeOpenAiUtf8(decoder), true); return }
      // An ASCII line delimiter cannot occur inside a valid multibyte sequence.
      // Parse preceding complete frames before a later decoding error, even in one network chunk.
      let start = 0
      for (let i = 0; i < next.value.length; i += 1) {
        if (next.value[i] !== 10 && next.value[i] !== 13) continue
        yield* consumeText(decodeOpenAiUtf8(decoder, next.value.subarray(start, i + 1), true))
        start = i + 1
      }
      if (start < next.value.length) {
        yield* consumeText(decodeOpenAiUtf8(decoder, next.value.subarray(start), true))
      }
    }
  } finally { await releaseStreamReader(reader, cleanup) }
}
