import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  SiteAgentChatResponseSchema, SiteAgentPilotSchema,
  type SiteAgentChatInput,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'

export const useSiteAgentPilot = () => {
  const api = useApiClient()
  return useQuery({ queryKey: ['site-agent-pilot'], retry: false,
    queryFn: () => api.get('/api/site-agent/pilot', SiteAgentPilotSchema) })
}

export const useSiteAgentChatApi = () => {
  const api = useApiClient()
  return useMemo(() => ({
    chat: (input: SiteAgentChatInput, signal: AbortSignal) =>
      api.post('/api/site-agent/chat', input, undefined, SiteAgentChatResponseSchema, { signal }),
    page: (pageEpoch: string, routeTemplate: string, instanceId: string) =>
      api.post('/api/site-agent/page', { pageEpoch, routeTemplate, instanceId }),
    save: (input: { observationId: string; pageEpoch: string; candidate: string; page: SiteAgentChatInput['page'] }) =>
      api.post<{ status: 'saved' | 'refused' }>('/api/site-agent/procedures', input),
  }), [api])
}
