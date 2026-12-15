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
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

const widgetPath = (endpointId: string) => `/api/v1/comms/website-chat/${encodeURIComponent(endpointId)}`

export const WebsiteChatFolderCandidatesSchema = z.object({
  spaces: z.array(z.object({
    spaceId: z.string().uuid(),
    name: z.string(),
    visibility: z.string(),
  })),
})
export type WebsiteChatFolderCandidates = z.infer<typeof WebsiteChatFolderCandidatesSchema>

const RemovedSchema = z.object({ removed: z.literal(true) })

export const useWebsiteChatWidget = (endpointId: string, enabled = true) =>
  useApiQuery({
    enabled,
    queryFn: async (api) => WebsiteChatWidgetSchema.parse(await api.get(widgetPath(endpointId))),
    queryKey: customerCommsKeys.websiteChat(endpointId),
    refetchInterval: 60_000,
  })

export const useWebsiteChatFolderCandidates = (endpointId: string, enabled: boolean) =>
  useApiQuery({
    enabled,
    queryFn: async (api) =>
      WebsiteChatFolderCandidatesSchema.parse(await api.get(`${widgetPath(endpointId)}/folder-candidates`)),
    queryKey: customerCommsKeys.websiteChatFolders(endpointId),
  })

export const useCreateWebsiteChat = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.endpoints()],
    mutationFn: async (api, input: WebsiteChatCreateInput) =>
      WebsiteChatCreateResponseSchema.parse(await api.post('/api/v1/comms/website-chat', input)),
  })

export const usePatchWebsiteChat = (endpointId: string) =>
  useApiMutation({
    mutationFn: async (api, patch: WebsiteChatWidgetPatch) =>
      WebsiteChatWidgetSchema.parse(await api.patch(widgetPath(endpointId), patch)),
    onSuccess: (widget: WebsiteChatWidget, _v, { queryClient }) => {
      queryClient.setQueryData(customerCommsKeys.websiteChat(endpointId), widget)
      void queryClient.invalidateQueries({ queryKey: customerCommsKeys.endpoints() })
    },
  })

export const useRotateWebsiteChatKey = (endpointId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.websiteChat(endpointId)],
    mutationFn: async (api) => WebsiteChatKeyRotationSchema.parse(await api.post(`${widgetPath(endpointId)}/key`, {})),
  })

export const useEnableWebsiteChatSupport = (endpointId: string) =>
  useApiMutation({
    mutationFn: async (api) =>
      WebsiteChatSupportEnabledSchema.parse(await api.post(`${widgetPath(endpointId)}/support`, {})),
    onSettled: async (_d, _e, _v, { queryClient }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: customerCommsKeys.websiteChat(endpointId) }),
        queryClient.invalidateQueries({ queryKey: customerCommsKeys.endpointAgents(endpointId) }),
        queryClient.invalidateQueries({ queryKey: customerCommsKeys.endpointAgentCandidates(endpointId) }),
        queryClient.invalidateQueries({ queryKey: customerCommsKeys.endpoints() }),
      ])
    },
  })

export const useRemoveWebsiteChat = (endpointId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.endpoints(), customerCommsKeys.websiteChat(endpointId)],
    mutationFn: async (api) => RemovedSchema.parse(await api.delete(widgetPath(endpointId), { remove: true })),
  })
