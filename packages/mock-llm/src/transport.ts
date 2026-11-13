import { inferenceTransport } from '@nessie/runtime'

const activeOrigins = new Map<string, number>()
const paths = new Set(['/v1/chat/completions', '/v1/embeddings', '/v1/models'])
let installed = false

/** Register one harness-owned server; production destinations keep their transport. */
export const installMockLlmTransport = (baseUrl: string): (() => void) => {
  const base = new URL(baseUrl)
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port
    || base.pathname !== '/v1' || base.username || base.password || base.search || base.hash) {
    throw new Error('The mock model must be an explicit loopback HTTP /v1 endpoint.')
  }
  if (!installed) {
    const original = inferenceTransport.fetch
    inferenceTransport.fetch = (rawUrl, init, options) => {
      const target = new URL(rawUrl)
      if (!activeOrigins.has(target.origin)) return original(rawUrl, init, options)
      if (!paths.has(target.pathname) || target.username || target.password || target.search || target.hash) {
        return Promise.reject(new Error('Unexpected mock model request.'))
      }
      return fetch(target, { ...init, redirect: 'manual' })
    }
    installed = true
  }
  activeOrigins.set(base.origin, (activeOrigins.get(base.origin) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const count = activeOrigins.get(base.origin) ?? 0
    if (count <= 1) activeOrigins.delete(base.origin)
    else activeOrigins.set(base.origin, count - 1)
  }
}
