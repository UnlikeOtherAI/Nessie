import { keepPreviousData, useInfiniteQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  NewsletterAgentsResponseSchema,
  NewsletterAudienceSchema,
  NewsletterCampaignReportSchema,
  NewsletterCampaignSchema,
  NewsletterCampaignsResponseSchema,
  NewsletterContentWriteResultSchema,
  NewsletterRecipientPageSchema,
  NewsletterRecordStandingSchema,
  NewsletterSendersResponseSchema,
  NewsletterSettingsSchema,
  NewsletterSubscriberAlertAgentsResponseSchema,
  NewsletterSubscriberAlertPreferenceSchema,
  NewsletterTemplateSchema,
  NewsletterTemplatesResponseSchema,
  NewsletterTestResultSchema,
  type NewsletterAgent,
  type NewsletterAudience,
  type NewsletterCampaign,
  type NewsletterCampaignCreate,
  type NewsletterCampaignReport,
  type NewsletterCampaignSummary,
  type NewsletterCampaignUpdate,
  type NewsletterEmailDocument,
  type NewsletterRecipientFilter,
  type NewsletterRecipientPage,
  type NewsletterRecordStanding,
  type NewsletterResend,
  type NewsletterSender,
  type NewsletterSettings,
  type NewsletterSettingsUpdate,
  type NewsletterSubscriberAlertPreference,
  type NewsletterSubscriberAlertPreferenceUpdate,
  type NewsletterTemplate,
  type UiLanguage,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { commsNewsletterKeys } from './keys'

const ROOT = '/api/v1/comms/newsletter'
const campaignPath = (id: string) => `${ROOT}/campaigns/${encodeURIComponent(id)}`
const SENDING_POLL_MS = 4_000
const LIST_POLL_MS = 30_000
const quiet = () => undefined
const isMoving = (campaigns: readonly NewsletterCampaignSummary[] | undefined) =>
  (campaigns ?? []).some((campaign) => campaign.status === 'sending')

const settleAll = (_d: unknown, _e: Error | null, _v: unknown, { queryClient }: { queryClient: QueryClient }) =>
  queryClient.invalidateQueries({ queryKey: commsNewsletterKeys.all })

export const useNewsletterCampaigns = (enabled = true) =>
  useApiQuery<NewsletterCampaignSummary[]>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) => NewsletterCampaignsResponseSchema.parse(await api.get(`${ROOT}/campaigns`)).campaigns,
    queryKey: commsNewsletterKeys.campaigns(),
    refetchInterval: (query) => (isMoving(query.state.data) ? SENDING_POLL_MS : LIST_POLL_MS),
  })

export const useNewsletterCampaign = (id: string | null) =>
  useApiQuery<NewsletterCampaign>({
    enabled: Boolean(id),
    queryFn: async (api) => NewsletterCampaignSchema.parse(await api.get(campaignPath(id ?? ''))),
    queryKey: commsNewsletterKeys.campaign(id ?? ''),
    refetchInterval: (query) => (query.state.data?.status === 'sending' ? SENDING_POLL_MS : false),
  })

export const useNewsletterReport = (id: string, enabled = true) =>
  useApiQuery<NewsletterCampaignReport>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) => NewsletterCampaignReportSchema.parse(await api.get(`${campaignPath(id)}/report`)),
    queryKey: commsNewsletterKeys.report(id),
    refetchInterval: LIST_POLL_MS,
  })

export const useNewsletterRecipients = (id: string, filter: NewsletterRecipientFilter, query: string) => {
  const api = useApiClient()
  return useInfiniteQuery({
    queryKey: commsNewsletterKeys.recipients(id, filter, query),
    initialPageParam: null as string | null,
    getNextPageParam: (page: NewsletterRecipientPage) => page.meta.nextCursor ?? null,
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }): Promise<NewsletterRecipientPage> =>
      NewsletterRecipientPageSchema.parse(
        await api.get(
          withQueryParams(`${campaignPath(id)}/recipients`, { filter, q: query.trim(), cursor: pageParam }),
        ),
      ),
  })
}

export const useNewsletterTemplates = (enabled = true) =>
  useApiQuery<NewsletterTemplate[]>({
    enabled,
    queryFn: async (api) => NewsletterTemplatesResponseSchema.parse(await api.get(`${ROOT}/templates`)).templates,
    queryKey: commsNewsletterKeys.templates(),
  })

export const useNewsletterSettings = (enabled = true) =>
  useApiQuery<NewsletterSettings>({
    enabled,
    queryFn: async (api) => NewsletterSettingsSchema.parse(await api.get(`${ROOT}/settings`)),
    queryKey: commsNewsletterKeys.settings(),
  })

export const useNewsletterSubscriberAlerts = () =>
  useApiQuery<NewsletterSubscriberAlertPreference>({
    queryFn: async (api) => NewsletterSubscriberAlertPreferenceSchema.parse(await api.get(`${ROOT}/subscriber-alerts`)),
    queryKey: commsNewsletterKeys.subscriberAlerts(),
  })

export const useNewsletterSubscriberAlertAgents = (enabled = true) =>
  useApiQuery<NewsletterAgent[]>({
    enabled,
    queryFn: async (api) =>
      NewsletterSubscriberAlertAgentsResponseSchema.parse(await api.get(`${ROOT}/subscriber-alerts/agents`)).agents,
    queryKey: commsNewsletterKeys.subscriberAlertAgents(),
  })

export const useUpdateNewsletterSubscriberAlerts = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    scope: { id: 'newsletter-subscriber-alert-preference' },
    mutationFn: async (value: NewsletterSubscriberAlertPreferenceUpdate) =>
      NewsletterSubscriberAlertPreferenceSchema.parse(await api.patch(`${ROOT}/subscriber-alerts`, value)),
    onError: quiet,
    onSuccess: (value) => client.setQueryData(commsNewsletterKeys.subscriberAlerts(), value),
  })
}

export const useNewsletterSenders = (enabled = true) =>
  useApiQuery<NewsletterSender[]>({
    enabled,
    queryFn: async (api) => NewsletterSendersResponseSchema.parse(await api.get(`${ROOT}/senders`)).senders,
    queryKey: commsNewsletterKeys.senders(),
  })

export const useNewsletterAgents = (enabled = true) =>
  useApiQuery<NewsletterAgent[]>({
    enabled,
    queryFn: async (api) => NewsletterAgentsResponseSchema.parse(await api.get(`${ROOT}/agents`)).agents,
    queryKey: commsNewsletterKeys.agents(),
  })

export const useNewsletterRecordStanding = (recordId: string | null) =>
  useApiQuery<NewsletterRecordStanding>({
    enabled: Boolean(recordId),
    queryFn: async (api) =>
      NewsletterRecordStandingSchema.parse(await api.get(`${ROOT}/records/${encodeURIComponent(recordId ?? '')}`)),
    queryKey: commsNewsletterKeys.record(recordId ?? ''),
  })

export const useRefreshNewsletter = () => {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: commsNewsletterKeys.all })
}

const useCampaignMutation = <TInput>(
  mutationFn: (api: ReturnType<typeof useApiClient>, input: TInput) => Promise<NewsletterCampaign>,
) =>
  useApiMutation({
    mutationFn,
    onError: quiet,
    onSuccess: (campaign, _v, { queryClient }) =>
      queryClient.setQueryData(commsNewsletterKeys.campaign(campaign.id), campaign),
    onSettled: settleAll,
  })

const useSettledNewsletterMutation = <TData, TInput>(
  mutationFn: (api: ReturnType<typeof useApiClient>, input: TInput) => Promise<TData>,
) =>
  useApiMutation({
    mutationFn,
    onError: quiet,
    onSettled: settleAll,
  })

export const useCreateNewsletterCampaign = () =>
  useCampaignMutation<NewsletterCampaignCreate>(async (api, input) =>
    NewsletterCampaignSchema.parse(await api.post(`${ROOT}/campaigns`, input)))

export const useUpdateNewsletterCampaign = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    scope: { id: 'newsletter-campaign-update' },
    mutationFn: async ({ id, patch }: { id: string; patch: NewsletterCampaignUpdate }) =>
      NewsletterCampaignSchema.parse(await api.patch(campaignPath(id), patch)),
    onError: quiet,
    onSuccess: (campaign) => client.setQueryData(commsNewsletterKeys.campaign(campaign.id), campaign),
    onSettled: () => client.invalidateQueries({ queryKey: commsNewsletterKeys.all }),
  })
}

export const useWriteNewsletterContent = () =>
  useApiMutation({
    mutationFn: async (api, input: { baseRevision: number; content: NewsletterEmailDocument; id: string }) =>
      NewsletterContentWriteResultSchema.parse(
        await api.put(`${campaignPath(input.id)}/content`, {
          baseRevision: input.baseRevision,
          content: input.content,
        }),
      ),
    onError: quiet,
  })

export const useStartNewsletterEmail = () =>
  useCampaignMutation<{ campaign: NewsletterCampaign; content: NewsletterEmailDocument }>(
    async (api, { campaign, content }) => {
      const written = NewsletterContentWriteResultSchema.parse(
        await api.put(`${campaignPath(campaign.id)}/content`, {
          baseRevision: campaign.contentRevision,
          content,
        }),
      )
      return { ...campaign, content, contentRevision: written.contentRevision, hasContent: content.content.length > 0 }
    },
  )

export const useDeleteNewsletterCampaign = () =>
  useSettledNewsletterMutation((api, id: string) => api.delete(campaignPath(id), { delete: true }))

export const useDuplicateNewsletterCampaign = () =>
  useCampaignMutation<{ id: string; name: string }>(async (api, { id, name }) =>
    NewsletterCampaignSchema.parse(await api.post(`${campaignPath(id)}/duplicate`, { name })))

export const useResolveNewsletterAudience = () =>
  useApiMutation({
    mutationFn: async (api, { id, restart }: { id: string; restart?: boolean }): Promise<NewsletterAudience> =>
      NewsletterAudienceSchema.parse(await api.post(`${campaignPath(id)}/audience`, restart ? { restart: true } : {})),
    onError: quiet,
  })

export const useSendNewsletterCampaign = () =>
  useCampaignMutation<{ id: string; language: UiLanguage }>(async (api, { id, language }) =>
    NewsletterCampaignSchema.parse(await api.post(`${campaignPath(id)}/send`, { language })))

export const useScheduleNewsletterCampaign = () =>
  useCampaignMutation<{ at: string; id: string; language: UiLanguage }>(async (api, { at, id, language }) =>
    NewsletterCampaignSchema.parse(await api.post(`${campaignPath(id)}/schedule`, { at, language })))

export const useUnscheduleNewsletterCampaign = () =>
  useCampaignMutation<string>(async (api, id) =>
    NewsletterCampaignSchema.parse(await api.post(`${campaignPath(id)}/unschedule`, {})))

export const useSendNewsletterTest = () =>
  useApiMutation({
    mutationFn: async (api, { id, language }: { id: string; language: UiLanguage }) =>
      NewsletterTestResultSchema.parse(await api.post(`${campaignPath(id)}/test`, { language })),
    onError: quiet,
  })

export const useResendNewsletterCampaign = () =>
  useCampaignMutation<NewsletterResend & { id: string }>(async (api, { id, ...choice }) =>
    NewsletterCampaignSchema.parse(await api.post(`${campaignPath(id)}/resend`, choice)))

export const useSaveNewsletterTemplate = () =>
  useSettledNewsletterMutation(async (api, input: { content: NewsletterEmailDocument; name: string }) =>
    NewsletterTemplateSchema.parse(await api.post(`${ROOT}/templates`, input)))

export const useDeleteNewsletterTemplate = () =>
  useSettledNewsletterMutation((api, id: string) => api.delete(`${ROOT}/templates/${encodeURIComponent(id)}`, { delete: true }))

export const useUpdateNewsletterSettings = () =>
  useSettledNewsletterMutation(async (api, patch: NewsletterSettingsUpdate) =>
    NewsletterSettingsSchema.parse(await api.put(`${ROOT}/settings`, patch)))

export const useSetNewsletterListAgent = () =>
  useSettledNewsletterMutation(async (api, { agentId, listId }: { agentId: string | null; listId: string }) =>
    NewsletterSettingsSchema.parse(await api.put(`${ROOT}/settings/list-agents/${encodeURIComponent(listId)}`, { agentId })))

export const useRemoveNewsletterSuppression = () =>
  useSettledNewsletterMutation((api, id: string) =>
    api.delete(`${ROOT}/suppressions/${encodeURIComponent(id)}`, { delete: true }))
