import { requestSiteAgentSession } from '@nessie/site-agent-browser'
import { useEffect, useRef, useState } from 'react'
import { getBaseUrl } from '../lib/api-client'
import { useAuthSession } from '../providers/AuthSessionProvider'

/** The public registration establishes the parent origin before any one-use session grant is accepted. */
export const useSiteAgentEmbedSession = (publicId: string, hostOrigin: string | null) => {
  const auth = useAuthSession()
  const latest = useRef(auth)
  latest.current = auth
  const [state, setState] = useState<'connecting' | 'ready' | 'failed'>('connecting')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setState('connecting')
    void (async () => {
      if (!hostOrigin) throw new Error('host_origin_required')
      const response = await fetch(`${getBaseUrl()}/api/site-agent/installations/${encodeURIComponent(publicId)}`
        + `/bootstrap?origin=${encodeURIComponent(hostOrigin)}`, { credentials: 'omit', signal: controller.signal })
      if (!response.ok) throw new Error('registration_unavailable')
      const body = await response.json() as { data?: { hostOrigin?: string; frameOrigin?: string } }
      if (body.data?.hostOrigin !== hostOrigin || body.data.frameOrigin !== window.location.origin) {
        throw new Error('registration_changed')
      }
      const token = await requestSiteAgentSession({ installationId: publicId, hostOrigin, signal: controller.signal })
      if (controller.signal.aborted) return
      if (token) await latest.current.redeemLoginCode(token, { installationId: publicId, hostOrigin })
      if (!controller.signal.aborted) setState('ready')
    })().catch(() => { if (!controller.signal.aborted) setState('failed') })
    return () => controller.abort()
  }, [attempt, hostOrigin, publicId])
  return { state, retry: () => setAttempt((value) => value + 1) }
}
