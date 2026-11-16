import type { SiteAgentHostResourceReference } from '@nessie/site-agent-browser'
import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  SiteAgentChatResponseSchema, SiteAgentPilotSchema,
  type SiteAgentChatInput, type SiteAgentProcedureInput,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { siteAgentKeys } from './keys'
import { useSessionQueryClient } from '../../providers/session-query-client'
import { copyShellBootQuery, useShellBootRefusalSubscription } from '../auth/shell-boot'

export type SiteAgentChatApi = ReturnType<typeof useSiteAgentChatApi> & {
  session?: {
    canSend: () => boolean
    subscribe: (listener: () => void) => () => void
    begin: (text: string, instanceId: string) => Promise<string>
    finish: (turnId: string, status: 'stopped' | 'interrupted') => Promise<void>
    recordCards: (turnId: string, cards: SiteAgentHostResourceReference[], signal: AbortSignal) =>
      Promise<SiteAgentHostResourceReference[]>
    claim: (turnId: string, signal: AbortSignal) => Promise<void>
  }
}

export const useSiteAgentPilot = (enabled = true) => {
  const api = useApiClient()
  const sessionClient = useSessionQueryClient()
  const client = useQueryClient()
  copyShellBootQuery(sessionClient, client, siteAgentKeys.pilot())
  const subscribed = useShellBootRefusalSubscription(client, siteAgentKeys.pilot(), enabled)
  return useQuery({ queryKey: siteAgentKeys.pilot(), retry: false, retryOnMount: false, enabled, subscribed,
    queryFn: () => api.get('/api/site-agent/pilot', SiteAgentPilotSchema) })
}

export const useSiteAgentChatApi = (base = '/api/site-agent', siteOrigin?: string) => {
  const api = useApiClient()
  return useMemo(() => ({
    chat: (input: SiteAgentChatInput, signal: AbortSignal) =>
      api.post(`${base}/chat`, input, siteOrigin ? { 'X-Nessie-Site-Origin': siteOrigin } : undefined,
        SiteAgentChatResponseSchema, { signal }),
    page: (pageEpoch: string, routeTemplate: string, instanceId: string) =>
      api.post(`${base}/page`, { pageEpoch, routeTemplate, instanceId },
        siteOrigin ? { 'X-Nessie-Site-Origin': siteOrigin } : undefined),
    save: (input: SiteAgentProcedureInput) =>
      api.post<{ status: 'saved' | 'refused' }>(`${base}/procedures`, input,
        siteOrigin ? { 'X-Nessie-Site-Origin': siteOrigin } : undefined),
  }), [api, base, siteOrigin])
}
