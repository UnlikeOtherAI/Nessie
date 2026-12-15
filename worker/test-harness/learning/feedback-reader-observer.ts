import { inferenceTransport } from '@nessie/runtime'
import { digest } from './writer-cap-wire.js'

const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

export const readJsonObject = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'string') return {}
  try { return object(JSON.parse(value)) } catch { return {} }
}

export type DeliveredMemoryRead = {
  memoryId: string
  callHash: string
  bodyHash: string
  resultHash: string
  sentAtMs: number
}
export type FeedbackReaderDelivery = { acceptedRequests: number; reads: DeliveredMemoryRead[] }

export const readTargetId = (input: unknown): string | undefined => {
  const { id, offset } = readJsonObject(input)
  return typeof id === 'string' && (offset === undefined || offset === 0) ? id : undefined
}

const retainedEvidenceLine = /^\[Retained evidence: [0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\]\n/u
const successfulCallLine = /\n\[Persisted successful tool_call id: ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\]$/u

const deliveredReads = (messages: unknown, targets: ReadonlySet<string>, sentAtMs: number): DeliveredMemoryRead[] => {
  if (!Array.isArray(messages)) return []
  const calls = new Map<string, string | undefined>()
  const result: Array<DeliveredMemoryRead & { callId: string }> = []
  for (const message of messages) {
    const fields = object(message)
    if (fields.role === 'assistant' && Array.isArray(fields.tool_calls)) {
      for (const call of fields.tool_calls.map(object)) {
        if (typeof call.id !== 'string' || call.id.length > 256) continue
        const fn = object(call.function)
        calls.set(call.id, !calls.has(call.id) && fn.name === 'memory_read' ? readTargetId(fn.arguments) : undefined)
      }
    }
    const { tool_call_id: callId, content } = fields
    if (fields.role !== 'tool' || typeof callId !== 'string' || typeof content !== 'string') continue
    const target = calls.get(callId)
    // Remove only the structural lines that the closed tool exchange adds to complete output.
    const body = readJsonObject(content.replace(retainedEvidenceLine, '').replace(successfulCallLine, ''))
    if (target === undefined || !targets.has(target) || body.id !== target
      || typeof body.content !== 'string' || body.nextOffset !== null) continue
    result.push({ callId, memoryId: target, callHash: digest(callId), bodyHash: digest(body.content),
      resultHash: digest(content), sentAtMs })
  }
  return result.flatMap(({ callId, ...receipt }) => calls.get(callId) === receipt.memoryId ? [receipt] : [])
}

/** Observe only this held-out run. Candidate bodies and request messages stay in memory. */
export const observeFeedbackReader = async <T>(input: { baseUrl: string; model: string; procedureIds: readonly string[] },
  run: () => Promise<T>): Promise<{ result: T; delivery: FeedbackReaderDelivery }> => {
  const endpoint = `${input.baseUrl.replace(/\/$/u, '')}/chat/completions`
  const { hostname, protocol } = new URL(endpoint)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname) || !['http:', 'https:'].includes(protocol)) {
    throw new Error('Feedback reader observation requires loopback inference.')
  }
  const targets = new Set(input.procedureIds)
  const seen = new Map<string, DeliveredMemoryRead | null>()
  const send = inferenceTransport.fetch
  let acceptedRequests = 0
  inferenceTransport.fetch = async (url, init) => {
    if (url !== endpoint || init.method !== 'POST' || typeof init.body !== 'string') return send(url, init)
    const request = readJsonObject(init.body)
    if (request.model !== input.model || request.stream !== true || !Array.isArray(request.messages)) return send(url, init)
    const receipts = deliveredReads(request.messages, targets, Date.now())
    const response = await send(url, init)
    if (response.ok) {
      acceptedRequests += 1
      for (const receipt of receipts) {
        const earlier = seen.get(receipt.callHash)
        if (earlier === undefined) seen.set(receipt.callHash, receipt)
        else if (earlier && earlier.resultHash !== receipt.resultHash) seen.set(receipt.callHash, null)
      }
    }
    return response
  }
  try {
    const result = await run()
    return { result, delivery: { acceptedRequests, reads: [...seen.values()].filter(receipt => receipt !== null) } }
  } finally { inferenceTransport.fetch = send }
}
