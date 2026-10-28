import { requestSiteAgentSession } from '@nessie/site-agent-browser'
import { SiteAgentChatResponseSchema } from '@nessie/schemas'
import { z } from 'zod'
import { getBaseUrl } from '../../lib/api-client'
import type { SiteAgentChatApi } from './chat'

const Config = z.object({ enabled: z.boolean(), canTeach: z.literal(false), hostOrigin: z.string(),
  frameOrigin: z.string(), assistantName: z.string().min(1).max(80) })

/** Each request needs the host's current authenticated session. Tokens never enter storage or URLs. */
export const siteAgentHostApi = (publicId: string, hostOrigin: string) => {
  const post = async (method: string, body: unknown, signal?: AbortSignal): Promise<unknown> => {
    const lifetime = signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000)
    const token = await requestSiteAgentSession({ installationId: publicId, hostOrigin, signal: lifetime, mode: 'host' })
    if (!token || signal?.aborted) throw new Error('site_session_unavailable')
    const response = await fetch(`${getBaseUrl()}/api/site-agent/host/${encodeURIComponent(publicId)}/${method}`, {
      method: 'POST', credentials: 'omit', signal: lifetime, body: JSON.stringify(body), headers: {
        'Content-Type': 'application/json', 'X-Nessie-Site-Origin': hostOrigin, 'X-Nessie-Site-Handoff': token,
      } })
    if (!response.ok) throw new Error('site_session_unavailable')
    const envelope = z.object({ data: z.unknown() }).parse(await response.json())
    return envelope.data
  }
  const chatApi: SiteAgentChatApi = {
    chat: async (input, signal) => SiteAgentChatResponseSchema.parse(await post('chat', input, signal)),
    page: (pageEpoch, routeTemplate, instanceId) => post('page', { pageEpoch, routeTemplate, instanceId }),
    save: async () => ({ status: 'refused' }),
  }
  return { chatApi, config: async (signal: AbortSignal) => Config.parse(await post('config', {}, signal)) }
}
