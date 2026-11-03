import { requestSiteAgentSession } from '@nessie/site-agent-browser'
import { useEffect, useRef, useState } from 'react'
import { getBaseUrl } from '../lib/api-client'

/** The public registration establishes the parent origin before any one-use session grant is accepted. */
export const useSiteAgentEmbedSession = (publicId: string, hostOrigin: string | null,
  sessionState: string,
  redeem: (token: string, target: { installationId: string; hostOrigin: string }) => Promise<void>) => {
  const latest = useRef(redeem)
  latest.current = redeem
  const [state, setState] = useState<'connecting' | 'ready' | 'failed'>('connecting')
  const [hostIdentity, setHostIdentity] = useState<{ assistantName: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const inherited = useRef(false)
  useEffect(() => {
    if (state === 'ready' && inherited.current && sessionState === 'unauthenticated') {
      setState('connecting')
      setAttempt((value) => value + 1)
    }
  }, [sessionState, state])
  useEffect(() => {
    const controller = new AbortController()
    setState('connecting')
    void (async () => {
      if (!hostOrigin) throw new Error('host_origin_required')
      const response = await fetch(`${getBaseUrl()}/api/site-agent/installations/${encodeURIComponent(publicId)}`
        + `/bootstrap?origin=${encodeURIComponent(hostOrigin)}`, { credentials: 'omit', signal: controller.signal })
      if (!response.ok) throw new Error('registration_unavailable')
      const body = await response.json() as { data?: { hostOrigin?: string; frameOrigin?: string;
        hostIdentity?: boolean; assistantName?: string } }
      if (body.data?.hostOrigin !== hostOrigin || body.data.frameOrigin !== window.location.origin) {
        throw new Error('registration_changed')
      }
      if (body.data.hostIdentity === true) {
        setHostIdentity({ assistantName: body.data.assistantName ?? '' })
        setState('ready')
        return
      }
      setHostIdentity(null)
      const token = await requestSiteAgentSession({ installationId: publicId, hostOrigin, signal: controller.signal })
      if (controller.signal.aborted) return
      if (token) {
        await latest.current(token, { installationId: publicId, hostOrigin })
        inherited.current = true
      }
      if (!controller.signal.aborted) setState('ready')
    })().catch(() => { if (!controller.signal.aborted) setState('failed') })
    return () => controller.abort()
  }, [attempt, hostOrigin, publicId])
  return { state, hostIdentity, retry: () => setAttempt((value) => value + 1) }
}
