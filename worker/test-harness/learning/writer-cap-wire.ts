import { createHash } from 'node:crypto'
import { inferenceTransport } from '@nessie/runtime'

export const digest = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex')
export const writerEndpoint = 'http://127.0.0.1:18080/v1/chat/completions'

const fieldType = (value: unknown): string =>
  value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const numeric = (value: unknown): number | null => Number.isSafeInteger(value) && Number(value) >= 0
  ? Number(value) : null
const safeFinish = (value: unknown): string | null =>
  typeof value === 'string' && ['stop', 'length', 'tool_calls', 'content_filter', 'error'].includes(value) ? value : null
const responseShape = async (response: Response) => {
  const read = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  let complete = false
  if (read) try {
    for (;;) {
      const piece = await read.read()
      if (piece.done) { complete = true; break }
      length += piece.value.length
      if (length > 262_144) { await read.cancel(); break }
      chunks.push(piece.value)
    }
  } catch {
    // Retain any complete frames preceding the failure.
  }
  const bytes = Buffer.concat(chunks)
  const text = new TextDecoder().decode(bytes)
  let frames = 0
  let finish: string | null = null
  let done = false
  let errorFrame: object | null = null
  let usage: object | null = null
  for (const event of text.matchAll(/(^|\n\n|\r\n\r\n)(data: [^\r\n]*)/gu)) {
    const data = event[2]!.slice(6)
    frames += 1
    if (data === '[DONE]') { done = true; break }
    let raw: unknown
    try { raw = JSON.parse(data) } catch { continue }
    const frame = object(raw)
    const first = object(Array.isArray(frame.choices) ? frame.choices[0] : undefined)
    finish = safeFinish(first.finish_reason) ?? finish
    if (frame.usage) {
      const counts = object(frame.usage)
      usage = { input: numeric(counts.prompt_tokens), output: numeric(counts.completion_tokens),
        total: numeric(counts.total_tokens), reasoning: numeric(object(counts.completion_tokens_details).reasoning_tokens) }
    }
    if (frame.error === undefined) continue
    const error = object(frame.error)
    errorFrame = { index: frames - 1, offset: Buffer.byteLength(text.slice(0, event.index + event[1]!.length)),
      sha256: digest(data), choicesType: fieldType(frame.choices), usageType: fieldType(frame.usage),
      errorType: fieldType(frame.error), messageType: fieldType(error.message), typeType: fieldType(error.type),
      codeType: fieldType(error.code), structuredRefusal: error.code === 'structured_output_failed'
        && error.type === 'structured_output_failed' }
  }
  return { httpStatus: response.status, transport: response.headers.get('content-type')?.startsWith('text/event-stream')
    ? 'sse' : 'other', complete, bytes: bytes.length, frames, done, finish, usage, errorFrame }
}

export type WriterResponseShape = Awaited<ReturnType<typeof responseShape>>

export const observeWriterWire = async <T>(input: { model: string; cap: number; expectedPromptHash?: string },
  run: () => Promise<T>) => {
  const send = inferenceTransport.fetch
  let calls = 0
  let observedPromptHash: string | undefined
  let capture: ReturnType<typeof responseShape> | undefined
  inferenceTransport.fetch = async (url, init) => {
    if (url !== writerEndpoint || init.method !== 'POST' || typeof init.body !== 'string' || calls !== 0) {
      throw new Error('The writer comparison permits one request to the pinned loopback endpoint per cell.')
    }
    const { max_completion_tokens: cap, ...request } = object(JSON.parse(init.body))
    const promptHash = digest(JSON.stringify(request))
    if (request.model !== input.model || request.reasoning_effort !== 'low'
      || request.stream !== true || object(request.response_format).type !== 'json_object'
      || cap !== input.cap || (input.expectedPromptHash && promptHash !== input.expectedPromptHash)) {
      throw new Error('The writer request differs from the registered comparison.')
    }
    calls += 1
    observedPromptHash = promptHash
    const response = await send(url, { ...init, redirect: 'error' })
    capture = responseShape(response.clone())
    return response
  }
  try {
    const result = await run()
    if (calls !== 1 || !observedPromptHash || !capture) throw new Error('The comparison has no physical response.')
    return { result, calls, requestHashWithoutCap: observedPromptHash, response: await capture }
  } finally {
    inferenceTransport.fetch = send
  }
}
