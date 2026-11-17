import { createAuthSessionApi, type SessionPayload } from '@nessie/client-core'
import { createShellBootStaging, fetchBootSession, ShellBootUnavailableError } from '../facades/auth/shell-boot'
import { getBaseUrl } from '../lib/api-client'
import { getSessionClientType } from '../lib/session-client'
import { isSiteAgentFrame } from '../lib/site-agent-frame-session'
import { refreshSiteAgentFrameSession } from '../lib/site-agent-frame-refresh'

export const createShellBootSessionApi = (accountSlot: () => string | null) => {
  const staging = createShellBootStaging()
  const api = createAuthSessionApi(getBaseUrl(), { accountSlot, sessionClient: getSessionClientType })
  return { staging, prepareSession: (payload: SessionPayload) => prepareShellBootSession(staging, payload),
    api: isSiteAgentFrame() ? { ...api, refresh: refreshSiteAgentFrameSession }
    : { ...api, fetchSession: (bearer: string | null) => fetchBootSession(api, bearer, staging) } }
}

export const prepareShellBootSession = async (
  staging: ReturnType<typeof createShellBootStaging>, payload: SessionPayload,
): Promise<void> => {
  // A verified cross-origin handoff leaves immediately. Its destination boots
  // after redeeming the proof; the departing document must not mount or read it.
  if (isSiteAgentFrame() || payload.tenantHandoff) return
  try {
    payload.me = (await staging.prepare(payload.token, payload.me)).me
  } catch (error) {
    // Nothing is staged, so nothing is seeded: the session this payload already
    // carries applies and each projection reads its own endpoint.
    if (!(error instanceof ShellBootUnavailableError)) throw error
  }
}
