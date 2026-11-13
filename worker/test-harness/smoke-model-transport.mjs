import { inferenceTransport } from '@nessie/runtime'

// The real worker's SSRF policy must also apply in smoke tests. Only the
// harness-owned HTTP mock receives a test wire; no production setting changes.
export const installSmokeModelTransport = (baseUrl) => {
  const base = new URL(baseUrl)
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port
    || base.pathname !== '/v1' || base.username || base.password || base.search || base.hash) {
    throw new Error('The smoke model must be an explicit loopback HTTP /v1 endpoint.')
  }
  const paths = new Set(['/v1/chat/completions', '/v1/embeddings', '/v1/models'])
  const original = inferenceTransport.fetch
  const scoped = (rawUrl, init, options) => {
    const target = new URL(rawUrl)
    if (target.origin !== base.origin) return original(rawUrl, init, options)
    if (!paths.has(target.pathname) || target.username || target.password || target.search || target.hash) {
      return Promise.reject(new Error('Unexpected smoke model request.'))
    }
    return fetch(target, { ...init, redirect: 'manual' })
  }
  inferenceTransport.fetch = scoped
  return () => {
    if (inferenceTransport.fetch !== scoped) throw new Error('Smoke model transport restoration is out of order.')
    inferenceTransport.fetch = original
  }
}

// Only child smoke processes receive this variable and explicitly preload this
// module. The production API and worker never import it.
if (process.env.SMOKE_MODEL_BASE_URL) installSmokeModelTransport(process.env.SMOKE_MODEL_BASE_URL)
