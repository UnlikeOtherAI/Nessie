import { OpenAiProtocolError } from './openai-tool-protocol.js'
import { registerStreamReaderCleanup, releaseStreamReader } from './stream-readers.js'

/** SSE framing is distinct from JSON decoding: comments and named pings are not malformed JSON. */
export const readOpenAiEvents = async function* (response: Response): AsyncGenerator<string> {
  if (!response.body) throw new OpenAiProtocolError('invalid_chunk')
  const reader = response.body.getReader()
  const cleanup = registerStreamReaderCleanup(reader)
  const decoder = new TextDecoder()
  let buffer = ''
  let event = ''
  let data: string[] = []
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
  try {
    while (true) {
      const next = await reader.read()
      buffer += next.done ? decoder.decode() : decoder.decode(next.value, { stream: true })
      let start = 0
      for (let i = 0; i < buffer.length; i += 1) {
        if (buffer[i] !== '\r' && buffer[i] !== '\n') continue
        if (buffer[i] === '\r' && i === buffer.length - 1 && !next.done) break
        const payload = line(buffer.slice(start, i))
        if (payload !== undefined) yield payload
        if (buffer[i] === '\r' && buffer[i + 1] === '\n') i += 1
        start = i + 1
      }
      buffer = buffer.slice(start)
      if (!next.done) continue
      // Some gateways omit the final newline; preserve terminal usage there.
      if (buffer) {
        const payload = line(buffer)
        if (payload !== undefined) yield payload
      }
      const payload = dispatch()
      if (payload !== undefined) yield payload
      return
    }
  } finally { await releaseStreamReader(reader, cleanup) }
}
