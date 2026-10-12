import { pinnedFetch } from '@nessie/runtime'
import { createPublicKey, verify, type JsonWebKey } from 'node:crypto'

type Key = JsonWebKey & { kid: string }
type Deps = { audience: string; serviceAccount: string; fetch?: typeof pinnedFetch; now?: () => number }

/** Fixed Google JWKS, bounded cache, and an exact Pub/Sub push identity. */
export const createGmailPushVerifier = (deps: Deps) => {
  let keys: Key[] = []
  let expiresAt = 0
  let lastFetchedAt = -Infinity
  let fetching: Promise<void> | null = null
  const fetchKeys = async () => {
    if (!fetching) fetching = (async () => {
      lastFetchedAt = (deps.now ?? Date.now)()
      const response = await (deps.fetch ?? pinnedFetch)('https://www.googleapis.com/oauth2/v3/certs', {
        signal: AbortSignal.timeout(5_000), redirect: 'error',
      })
      if (!response.ok) throw new Error('Google signing keys unavailable')
      const body = await response.json() as { keys?: Key[] }
      if (!Array.isArray(body.keys) || body.keys.length > 20) throw new Error('Invalid Google signing keys')
      keys = body.keys.filter((key) => key.kty === 'RSA' && typeof key.kid === 'string')
      lastFetchedAt = (deps.now ?? Date.now)()
      expiresAt = lastFetchedAt + 5 * 60_000
    })().finally(() => { fetching = null })
    await fetching
  }
  return async (authorization: string | undefined): Promise<boolean> => {
    if (!deps.audience || !deps.serviceAccount || !authorization?.startsWith('Bearer ')) return false
    const token = authorization.slice(7)
    if (token.length > 16_384) return false
    try {
      const parts = token.split('.')
      if (parts.length !== 3) return false
      const [head, payload, signature] = parts as [string, string, string]
      const header = JSON.parse(Buffer.from(head, 'base64url').toString()) as { alg?: string; kid?: string }
      if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false
      const now = (deps.now ?? Date.now)()
      if (now >= expiresAt) {
        if (fetching) await fetching
        else if (now - lastFetchedAt >= 60_000) await fetchKeys()
        else return false
      }
      let key = keys.find((value) => value.kid === header.kid)
      if (!key && now - lastFetchedAt >= 60_000) {
        await fetchKeys(); key = keys.find((value) => value.kid === header.kid)
      }
      if (!key || !verify('RSA-SHA256', Buffer.from(`${head}.${payload}`),
        createPublicKey({ key, format: 'jwk' }), Buffer.from(signature, 'base64url'))) return false
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>
      return (claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com')
        && claims.aud === deps.audience
        && claims.email === deps.serviceAccount
        && claims.email_verified === true
        && typeof claims.exp === 'number' && claims.exp * 1000 > now
        && typeof claims.iat === 'number' && claims.iat * 1000 <= now + 60_000
    } catch { return false }
  }
}
