import type { SessionPayload } from '@nessie/client-core'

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
