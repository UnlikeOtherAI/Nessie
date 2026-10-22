import { AuthSessionApiError, SessionMutationLoss, type SessionPayload } from '@nessie/client-core'
import { getBaseUrl } from './api-client'

let handle: string | null = null
let listening = false
const end = (frameRefreshToken: string) => fetch(`${getBaseUrl()}/api/auth/site-agent/end`, {
  method: 'POST', credentials: 'omit', keepalive: true, headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ frameRefreshToken }),
}).catch(() => undefined)

/** Replacement and document disposal retire only the frame's independent family. No browser cookie is created. */
export const adoptSiteAgentFrameSession = (next: string): void => {
  if (handle && handle !== next) void end(handle)
  handle = next
  if (listening) return
  listening = true
  window.addEventListener('pagehide', (event) => {
    if (event.persisted || !handle) return
    const previous = handle
    handle = null
    void end(previous)
  })
}

export const refreshSiteAgentFrameSession = async (): Promise<SessionPayload | null> => {
  if (!handle) return null
  let response: Response
  try {
    response = await fetch(`${getBaseUrl()}/api/auth/site-agent/refresh`, {
      method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ frameRefreshToken: handle }),
    })
  } catch (error) { throw new SessionMutationLoss('Frame renewal response was lost.', error) }
  if (response.status === 401) { handle = null; return null }
  if (!response.ok) {
    throw new AuthSessionApiError('Chat renewal is temporarily unavailable.', undefined, response.status)
  }
  try {
    const body = await response.json() as { data: SessionPayload & { frameRefreshToken?: unknown } }
    const { frameRefreshToken, ...session } = body.data
    if (typeof frameRefreshToken !== 'string'
      || !/^[A-Za-z0-9_-]{43}$/.test(frameRefreshToken)) throw new Error('invalid_frame_renewal')
    handle = frameRefreshToken
    return { ...session, accountSlot: null }
  } catch (error) { throw new SessionMutationLoss('Frame renewal response could not be read.', error) }
}
