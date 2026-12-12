import { safeFetch } from '@nessie/runtime'
import type { FetchLike, FetchResponse } from '@nessie/comms-microsoft'

/**
 * The transport every Microsoft Graph tool call uses: the pinned egress fetch
 * (docs/standards/egress.md) with its own deadline, because a Graph endpoint
 * that accepts the connection and then stalls would otherwise outlive the
 * tool's timeout and could complete a write after the loop gave up on it.
 * File downloads get a longer deadline and a byte bound that stops reading the
 * moment a body is larger than it may be.
 */
const GRAPH_TIMEOUT_MS = 15_000
const DOWNLOAD_TIMEOUT_MS = 60_000

export class GraphBodyTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`[microsoft-graph] the file is larger than ${maxBytes} bytes`)
    this.name = 'GraphBodyTooLargeError'
  }
}

const readBounded = async (response: Response, maxBytes: number): Promise<Uint8Array> => {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel()
    throw new GraphBodyTooLargeError(maxBytes)
  }
  if (!response.body) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new GraphBodyTooLargeError(maxBytes)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

const adapt = (response: Response): FetchResponse => ({
  ok: response.ok,
  status: response.status,
  json: () => response.json(),
  text: () => response.text(),
  bytes: (maxBytes) => readBounded(response, maxBytes),
})

export const graphFetch: FetchLike = async (url, init) => {
  const timeoutSignal = AbortSignal.timeout(init?.method === 'GET' && !url.startsWith('https://graph.microsoft.com/')
    ? DOWNLOAD_TIMEOUT_MS : GRAPH_TIMEOUT_MS)
  const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
  return adapt(await safeFetch(url, { ...init, signal }))
}
