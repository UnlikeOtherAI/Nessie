import { SiteAgentChatResponseSchema } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { requestSiteAgentSession } from '@nessie/site-agent-browser'
import { z } from 'zod'
import { getBaseUrl } from '../../lib/api-client'
import { createHostConversationApi } from './host-conversations'
import type { SiteAgentChatApi } from './chat'

const Config = z.object({ enabled: z.boolean(), canTeach: z.literal(false), hostOrigin: z.string(),
  frameOrigin: z.string(), assistantName: z.string().min(1).max(80) })

/** Each request needs the host's current authenticated session. Tokens never enter storage or URLs. */
export const siteAgentHostApi = (publicId: string, hostOrigin: string, controls = false) => {
  const post = async (method: string, body: unknown, signal?: AbortSignal): Promise<unknown> => {
    const lifetime = signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000)
    const token = await requestSiteAgentSession({ installationId: publicId, hostOrigin, signal: lifetime, mode: 'host' })
    if (!token || signal?.aborted) throw new Error('site_session_unavailable')
    const response = await fetch(`${getBaseUrl()}/api/site-agent/host/${encodeURIComponent(publicId)}/${method}`, {
      method: 'POST', credentials: 'omit', signal: lifetime, body: JSON.stringify(body), headers: {
        'Content-Type': 'application/json', 'X-Nessie-Site-Origin': hostOrigin, 'X-Nessie-Site-Handoff': token,
      } })
    if (!response.ok) {
      const refusal = z.object({ error: z.object({ code: z.string().max(80) }) })
        .safeParse(await response.json().catch(() => null))
      throw new ApiClientError('Site assistance could not complete this request.',
        refusal.success ? refusal.data.error.code : undefined, response.status)
    }
    const envelope = z.object({ data: z.unknown() }).parse(await response.json())
    return envelope.data
  }
  const history = createHostConversationApi(post)
  const chatApi: SiteAgentChatApi = {
    chat: controls ? history.chat : async (input, signal) =>
      SiteAgentChatResponseSchema.parse(await post('chat', input, signal)),
    ...(controls ? { session: history.session } : {}),
    page: (pageEpoch, routeTemplate, instanceId) => post('page', { pageEpoch, routeTemplate, instanceId }),
    save: async () => ({ status: 'refused' }),
  }
  return { chatApi, history, config: async (signal: AbortSignal) => Config.parse(await post('config', {}, signal)) }
}
