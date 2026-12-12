import { pinnedFetch } from '@nessie/runtime'
import { decodeProtectedHeader, importJWK, jwtVerify, type JWK } from 'jose'

type Key = JWK & { kid: string }
type ImportedKey = { kid: string; key: Awaited<ReturnType<typeof importJWK>> }
type Deps = { audience: string; serviceAccount: string; fetch?: typeof pinnedFetch; now?: () => number }

/** Fixed Google JWKS, bounded cache, and an exact Pub/Sub push identity. */
export const createGmailPushVerifier = (deps: Deps) => {
  let keys: ImportedKey[] = []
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
      const imported = await Promise.allSettled(body.keys
        .filter((key) => key.kty === 'RSA' && typeof key.kid === 'string'
          && (key.alg === undefined || key.alg === 'RS256') && (key.use === undefined || key.use === 'sig'))
        .map(async (key) => ({ kid: key.kid, key: await importJWK(key, 'RS256') })))
      keys = imported.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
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
      const header = decodeProtectedHeader(token)
      if (header.alg !== 'RS256' || typeof header.kid !== 'string'
        || header.b64 !== undefined || header.crit !== undefined
        || (header.typ !== undefined && header.typ !== 'JWT')) return false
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
      if (!key) return false
      const { payload: claims } = await jwtVerify(token, key.key, {
        algorithms: ['RS256'],
        audience: deps.audience,
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        requiredClaims: ['exp', 'iat'],
        currentDate: new Date(now),
      })
      return claims.aud === deps.audience
        && claims.email === deps.serviceAccount
        && claims.email_verified === true
        && typeof claims.exp === 'number' && Number.isFinite(claims.exp) && claims.exp * 1000 > now
        && typeof claims.iat === 'number' && Number.isFinite(claims.iat) && claims.iat * 1000 <= now + 60_000
    } catch { return false }
  }
}
