import type { SessionPayload } from '@nessie/client-core'

const MAX_DEBUG_JSON_LENGTH = 8192
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))

export type SessionDebugImport = {
  token: string
}

export type SessionDebugImportErrorCode =
  | 'missingDump' | 'oversizedDump' | 'invalidJson' | 'missingToken'
  | 'wrongServer' | 'unusableToken' | 'conflictingTokens'

export class SessionDebugImportError extends Error {
  constructor(readonly code: SessionDebugImportErrorCode, message: string) {
    super(message)
    this.name = 'SessionDebugImportError'
  }
}

/** Accept only a one-off code or the exact app-bound {url,token} shape. */
export const parseSessionDebugImport = (raw: string, expectedUrl: string): SessionDebugImport => {
  const trimmed = raw.trim()
  if (!trimmed) throw new SessionDebugImportError('missingDump', 'Paste a login code.')
  if (trimmed.length > MAX_DEBUG_JSON_LENGTH) throw new SessionDebugImportError('oversizedDump', 'Code is too long.')
  let token = trimmed
  if (trimmed.startsWith('{')) {
    let parsed: unknown
    try { parsed = JSON.parse(trimmed) } catch {
      throw new SessionDebugImportError('invalidJson', 'Invalid login JSON.')
    }
    if (!isRecord(parsed) || Object.keys(parsed).length !== 2 || typeof parsed.url !== 'string'
      || typeof parsed.token !== 'string') {
      throw new SessionDebugImportError('missingToken', 'Expected URL and login code.')
    }
    try {
      const url = new URL(parsed.url)
      if (url.origin !== new URL(expectedUrl).origin || url.pathname !== '/'
        || url.search || url.hash || url.username || url.password) throw new Error('wrong app')
    } catch { throw new SessionDebugImportError('wrongServer', 'This code belongs to another app.') }
    token = parsed.token
  }
  if (token.length > 4096 || !/^(?:[A-Za-z0-9_-]{43}|nessie-login-v1\.[A-Za-z0-9_-]+)$/.test(token)) {
    throw new SessionDebugImportError('unusableToken', 'Invalid login code.')
  }
  return { token }
}

export const redeemSessionDebugCode = async (
  token: string, siteAgent?: { installationId: string; hostOrigin: string },
): Promise<SessionPayload> => {
  const { getBaseUrl } = await import('./api-client')
  const { mintAccountSlot } = await import('./account-slots')
  const accountSlot = siteAgent ? null : mintAccountSlot()
  const response = await fetch(`${getBaseUrl()}/api/auth/debug-login/redeem`, {
    method: 'POST', credentials: siteAgent ? 'omit' : 'include',
    headers: { 'Content-Type': 'application/json', ...(accountSlot ? { 'x-nessie-account-slot': accountSlot } : {}) },
    body: JSON.stringify({ token, ...(siteAgent ? { siteAgent } : {}) }),
  })
  if (!response.ok) throw new Error('This code expired, was renewed, or was already used.')
  const body = await response.json() as { data: SessionPayload & { frameRefreshToken?: string } }
  const { frameRefreshToken, ...session } = body.data
  if (siteAgent) {
    if (!frameRefreshToken || !/^[A-Za-z0-9_-]{43}$/.test(frameRefreshToken)) {
      throw new Error('Missing frame renewal handle')
    }
    const { adoptSiteAgentFrameSession } = await import('./site-agent-frame-refresh')
    adoptSiteAgentFrameSession(frameRefreshToken)
  }
  return { ...session, accountSlot }
}
