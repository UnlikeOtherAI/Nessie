import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  WebsiteChatCreateResponseSchema,
  WebsiteChatKeyRotationSchema,
  WebsiteChatSupportEnabledSchema,
  WebsiteChatWidgetSchema,
  type WebsiteChatCreateInput,
  type WebsiteChatWidget,
  type WebsiteChatWidgetPatch,
} from '@nessie/schemas'
import { z } from 'zod'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { customerCommsKeys } from './keys'

/*
 * The website chat widget behind a `web` channel
 * (docs/plans/2026-10-16-website-chat/api.md → Admin routes). The page reads
 * the whole widget once and patches it as controls change; every patch
 * carries the revision the page read, and a stale one hands back the live
 * widget so the page redraws from it.
 */

const widgetPath = (endpointId: string) => `/api/comms/website-chat/${encodeURIComponent(endpointId)}`

export const WebsiteChatFolderCandidatesSchema = z.object({
  spaces: z.array(z.object({
    spaceId: z.string().uuid(),
    name: z.string(),
    visibility: z.string(),
  })),
})
export type WebsiteChatFolderCandidates = z.infer<typeof WebsiteChatFolderCandidatesSchema>

const RemovedSchema = z.object({ removed: z.literal(true) })

export const useWebsiteChatWidget = (endpointId: string, enabled = true) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.websiteChat(endpointId),
    queryFn: async () => WebsiteChatWidgetSchema.parse(await api.get(widgetPath(endpointId))),
    // "Live on …" and today's count move without anyone pressing anything.
    refetchInterval: 60_000,
  })
}

export const useWebsiteChatFolderCandidates = (endpointId: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.websiteChatFolders(endpointId),
    queryFn: async () => WebsiteChatFolderCandidatesSchema.parse(await api.get(`${widgetPath(endpointId)}/folder-candidates`)),
  })
}

export const useCreateWebsiteChat = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: WebsiteChatCreateInput) =>
      WebsiteChatCreateResponseSchema.parse(await api.post('/api/comms/website-chat', input)),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() })
    },
  })
}

/** The page's autosave writer: the answer replaces what the page holds. */
export const usePatchWebsiteChat = (endpointId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (patch: WebsiteChatWidgetPatch) =>
      WebsiteChatWidgetSchema.parse(await api.patch(widgetPath(endpointId), patch)),
    onSuccess: (widget: WebsiteChatWidget) => {
      client.setQueryData(customerCommsKeys.websiteChat(endpointId), widget)
      // The channel's label and address live on the endpoint list too.
      void client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() })
    },
  })
}

export const useRotateWebsiteChatKey = (endpointId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async () => WebsiteChatKeyRotationSchema.parse(await api.post(`${widgetPath(endpointId)}/key`, {})),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: customerCommsKeys.websiteChat(endpointId) })
    },
  })
}

/** Makes or reuses the team's Support agent and lets it answer this channel automatically. */
export const useEnableWebsiteChatSupport = (endpointId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async () => WebsiteChatSupportEnabledSchema.parse(await api.post(`${widgetPath(endpointId)}/support`, {})),
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: customerCommsKeys.websiteChat(endpointId) }),
        client.invalidateQueries({ queryKey: customerCommsKeys.endpointAgents(endpointId) }),
        client.invalidateQueries({ queryKey: customerCommsKeys.endpointAgentCandidates(endpointId) }),
        // The first agent creates the channel's activity room.
        client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() }),
      ])
    },
  })
}

/**
 * The manager becomes the person visitors are added to Records as, which
 * clears a CRM identity problem. The answer is the widget, with its revision
 * advanced, so the open page adopts it.
 */
export const useTakeOverWebsiteChatCrmIdentity = (endpointId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async () => WebsiteChatWidgetSchema.parse(await api.post(`${widgetPath(endpointId)}/crm-identity`, {})),
    onSuccess: (widget: WebsiteChatWidget) => {
      client.setQueryData(customerCommsKeys.websiteChat(endpointId), widget)
    },
  })
}

export const useRemoveWebsiteChat = (endpointId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async () => RemovedSchema.parse(await api.delete(widgetPath(endpointId), { remove: true })),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() }),
        client.invalidateQueries({ queryKey: customerCommsKeys.websiteChat(endpointId) }),
      ])
    },
  })
}
