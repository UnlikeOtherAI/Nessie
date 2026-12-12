import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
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
  NewsletterSubscriberAlertPreferenceSchema,
  NewsletterSubscriberAlertAgentsResponseSchema,
  type NewsletterSubscriberAlertPreference,
  type NewsletterSubscriberAlertPreferenceUpdate,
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
  type NewsletterTemplate,
  type UiLanguage,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { commsNewsletterKeys } from './keys'

/**
 * Clients › Newsletter (docs/standards/newsletter.md). The server answers the
 * team the reader is in; nothing here names one. Every screen reads through
 * these hooks and every button is one of these mutations.
 */
const ROOT = '/api/v1/comms/newsletter'
const campaignPath = (id: string) => `${ROOT}/campaigns/${encodeURIComponent(id)}`

/** A campaign that is going out changes by the second; everything else by the minute. */
const SENDING_POLL_MS = 4_000
const LIST_POLL_MS = 30_000

const isMoving = (campaigns: readonly NewsletterCampaignSummary[] | undefined) =>
  (campaigns ?? []).some((campaign) => campaign.status === 'sending')

/** Every campaign of the team, without its email. */
export const useNewsletterCampaigns = (enabled = true) => {
  const api = useApiClient()
  return useQuery<NewsletterCampaignSummary[]>({
    enabled,
    queryKey: commsNewsletterKeys.campaigns(),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (isMoving(query.state.data) ? SENDING_POLL_MS : LIST_POLL_MS),
    queryFn: async () => NewsletterCampaignsResponseSchema.parse(await api.get(`${ROOT}/campaigns`)).campaigns,
  })
}

/** One campaign with its email. */
export const useNewsletterCampaign = (id: string | null) => {
  const api = useApiClient()
  return useQuery<NewsletterCampaign>({
    enabled: Boolean(id),
    queryKey: commsNewsletterKeys.campaign(id ?? ''),
    refetchInterval: (query) => (query.state.data?.status === 'sending' ? SENDING_POLL_MS : false),
    queryFn: async () => NewsletterCampaignSchema.parse(await api.get(campaignPath(id ?? ''))),
  })
}

/** Totals, the first day, the links and why people left. */
export const useNewsletterReport = (id: string, enabled = true) => {
  const api = useApiClient()
  return useQuery<NewsletterCampaignReport>({
    enabled,
    queryKey: commsNewsletterKeys.report(id),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_POLL_MS,
    queryFn: async () => NewsletterCampaignReportSchema.parse(await api.get(`${campaignPath(id)}/report`)),
  })
}

/** A campaign's recipients, a page at a time, by what they did. */
export const useNewsletterRecipients = (id: string, filter: NewsletterRecipientFilter, query: string) => {
  const api = useApiClient()
  return useInfiniteQuery({
    queryKey: commsNewsletterKeys.recipients(id, filter, query),
    initialPageParam: null as string | null,
    getNextPageParam: (page: NewsletterRecipientPage) => page.meta.nextCursor ?? null,
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }): Promise<NewsletterRecipientPage> => {
      const params = new URLSearchParams({ filter })
      if (query.trim()) params.set('q', query.trim())
      if (pageParam) params.set('cursor', pageParam)
      return NewsletterRecipientPageSchema.parse(await api.get(`${campaignPath(id)}/recipients?${params.toString()}`))
    },
  })
}

export const useNewsletterTemplates = (enabled = true) => {
  const api = useApiClient()
  return useQuery<NewsletterTemplate[]>({
    enabled,
    queryKey: commsNewsletterKeys.templates(),
    queryFn: async () => NewsletterTemplatesResponseSchema.parse(await api.get(`${ROOT}/templates`)).templates,
  })
}

export const useNewsletterSettings = (enabled = true) => {
  const api = useApiClient()
  return useQuery<NewsletterSettings>({
    enabled,
    queryKey: commsNewsletterKeys.settings(),
    queryFn: async () => NewsletterSettingsSchema.parse(await api.get(`${ROOT}/settings`)),
  })
}

/** How the signed-in member hears about confirmed subscribers in this team. */
export const useNewsletterSubscriberAlerts = () => {
  const api = useApiClient()
  return useQuery<NewsletterSubscriberAlertPreference>({
    queryKey: commsNewsletterKeys.subscriberAlerts(),
    queryFn: async () => NewsletterSubscriberAlertPreferenceSchema.parse(
      await api.get(`${ROOT}/subscriber-alerts`)),
  })
}

/** Agents this member may use for private subscriber updates in the selected team. */
export const useNewsletterSubscriberAlertAgents = (enabled = true) => {
  const api = useApiClient()
  return useQuery<NewsletterAgent[]>({
    enabled,
    queryKey: commsNewsletterKeys.subscriberAlertAgents(),
    queryFn: async () => NewsletterSubscriberAlertAgentsResponseSchema.parse(
      await api.get(`${ROOT}/subscriber-alerts/agents`)).agents,
  })
}

export const useUpdateNewsletterSubscriberAlerts = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    scope: { id: 'newsletter-subscriber-alert-preference' },
    mutationFn: async (value: NewsletterSubscriberAlertPreferenceUpdate) =>
      NewsletterSubscriberAlertPreferenceSchema.parse(await api.patch(`${ROOT}/subscriber-alerts`, value)),
    onError: () => undefined,
    onSuccess: (value) => client.setQueryData(commsNewsletterKeys.subscriberAlerts(), value),
  })
}

/** The team mailboxes the reader may send a newsletter through. */
export const useNewsletterSenders = (enabled = true) => {
  const api = useApiClient()
  return useQuery<NewsletterSender[]>({
    enabled,
    queryKey: commsNewsletterKeys.senders(),
    queryFn: async () => NewsletterSendersResponseSchema.parse(await api.get(`${ROOT}/senders`)).senders,
  })
}

/** The agents that can be put in charge of following up. */
export const useNewsletterAgents = (enabled = true) => {
  const api = useApiClient()
  return useQuery<NewsletterAgent[]>({
    enabled,
    queryKey: commsNewsletterKeys.agents(),
    queryFn: async () => NewsletterAgentsResponseSchema.parse(await api.get(`${ROOT}/agents`)).agents,
  })
}

/**
 * What the newsletters know about one record of the team's CRM, for its page.
 * A team has one CRM, so the record's own id names it.
 */
export const useNewsletterRecordStanding = (recordId: string | null) => {
  const api = useApiClient()
  return useQuery<NewsletterRecordStanding>({
    enabled: Boolean(recordId),
    queryKey: commsNewsletterKeys.record(recordId ?? ''),
    queryFn: async () => NewsletterRecordStandingSchema.parse(
      await api.get(`${ROOT}/records/${encodeURIComponent(recordId ?? '')}`),
    ),
  })
}

/** Any change moves the lists, the open campaign and its report. */
export const useRefreshNewsletter = () => {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: commsNewsletterKeys.all })
}

// Each screen names a refusal beside the control that caused it, so the
// app-wide "Something went wrong" toast is kept off these.
const quiet = () => undefined

/**
 * A write that answers the campaign puts that answer on screen at once. The
 * refresh that follows would get there too, a round trip later, and in between
 * a row that saves as it changes would show the value it had before.
 */
const useKeepCampaign = () => {
  const client = useQueryClient()
  return (campaign: NewsletterCampaign) => client.setQueryData(commsNewsletterKeys.campaign(campaign.id), campaign)
}

export const useCreateNewsletterCampaign = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  const keep = useKeepCampaign()
  return useMutation({
    mutationFn: async (input: NewsletterCampaignCreate) =>
      NewsletterCampaignSchema.parse(await api.post(`${ROOT}/campaigns`, input)),
    onError: quiet,
    onSuccess: keep,
    onSettled: refresh,
  })
}

export const useUpdateNewsletterCampaign = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  const keep = useKeepCampaign()
  return useMutation({
    // All field patches share one campaign write lane, including callers in
    // different setup rows. A refused write releases the next queued patch.
    scope: { id: 'newsletter-campaign-update' },
    mutationFn: async ({ id, patch }: { id: string; patch: NewsletterCampaignUpdate }) =>
      NewsletterCampaignSchema.parse(await api.patch(campaignPath(id), patch)),
    onError: quiet,
    onSuccess: keep,
    onSettled: refresh,
  })
}

/**
 * Writes the whole email over the revision the builder last read; a newer one
 * answers a conflict. The builder writes as a person types, so nothing is
 * re-read here: it refreshes once, when it is left (`useRefreshNewsletter`).
 */
export const useWriteNewsletterContent = () => {
  const api = useApiClient()
  return useMutation({
    mutationFn: async (input: { baseRevision: number; content: NewsletterEmailDocument; id: string }) =>
      NewsletterContentWriteResultSchema.parse(await api.put(`${campaignPath(input.id)}/content`, {
        baseRevision: input.baseRevision, content: input.content,
      })),
    onError: quiet,
  })
}

/**
 * A draft's first email, from a starting point. Unlike the builder's own
 * saves it puts the email on the campaign at once, since the builder opens
 * next and takes the email from the campaign it is given.
 */
export const useStartNewsletterEmail = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  const keep = useKeepCampaign()
  return useMutation({
    mutationFn: async ({ campaign, content }: { campaign: NewsletterCampaign; content: NewsletterEmailDocument }) => {
      const written = NewsletterContentWriteResultSchema.parse(await api.put(`${campaignPath(campaign.id)}/content`, {
        baseRevision: campaign.contentRevision, content,
      }))
      return { ...campaign, content, contentRevision: written.contentRevision, hasContent: content.content.length > 0 }
    },
    onError: quiet,
    onSuccess: keep,
    onSettled: refresh,
  })
}

export const useDeleteNewsletterCampaign = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  return useMutation({
    mutationFn: (id: string) => api.delete(campaignPath(id), { delete: true }),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useDuplicateNewsletterCampaign = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  const keep = useKeepCampaign()
  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) =>
      NewsletterCampaignSchema.parse(await api.post(`${campaignPath(id)}/duplicate`, { name })),
    onError: quiet,
    onSuccess: keep,
    onSettled: refresh,
  })
}

/**
 * Works out who a campaign goes to, a slice a call: the people are read from
 * the CRM as the person asking. The caller repeats it until `state` is
 * `ready`, showing `looked` of `total` meanwhile.
 */
export const useResolveNewsletterAudience = () => {
  const api = useApiClient()
  return useMutation({
    mutationFn: async ({ id, restart }: { id: string; restart?: boolean }): Promise<NewsletterAudience> =>
      NewsletterAudienceSchema.parse(await api.post(`${campaignPath(id)}/audience`, restart ? { restart: true } : {})),
    onError: quiet,
  })
}

export const useSendNewsletterCampaign = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  const keep = useKeepCampaign()
  return useMutation({
    mutationFn: async ({ id, language }: { id: string; language: UiLanguage }) =>
      NewsletterCampaignSchema.parse(await api.post(`${campaignPath(id)}/send`, { language })),
    onError: quiet,
    onSuccess: keep,
    onSettled: refresh,
  })
}

export const useScheduleNewsletterCampaign = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  const keep = useKeepCampaign()
  return useMutation({
    mutationFn: async ({ at, id, language }: { at: string; id: string; language: UiLanguage }) =>
      NewsletterCampaignSchema.parse(await api.post(`${campaignPath(id)}/schedule`, { at, language })),
    onError: quiet,
    onSuccess: keep,
    onSettled: refresh,
  })
}

export const useUnscheduleNewsletterCampaign = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  const keep = useKeepCampaign()
  return useMutation({
    mutationFn: async (id: string) => NewsletterCampaignSchema.parse(await api.post(`${campaignPath(id)}/unschedule`, {})),
    onError: quiet,
    onSuccess: keep,
    onSettled: refresh,
  })
}

/** Sends the email to the person asking, at their own address. */
export const useSendNewsletterTest = () => {
  const api = useApiClient()
  return useMutation({
    mutationFn: async ({ id, language }: { id: string; language: UiLanguage }) =>
      NewsletterTestResultSchema.parse(await api.post(`${campaignPath(id)}/test`, { language })),
    onError: quiet,
  })
}

/** Makes the resend: a draft naming the original, whose audience is then worked out and sent like any other. */
export const useResendNewsletterCampaign = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  const keep = useKeepCampaign()
  return useMutation({
    mutationFn: async ({ id, ...choice }: NewsletterResend & { id: string }) =>
      NewsletterCampaignSchema.parse(await api.post(`${campaignPath(id)}/resend`, choice)),
    onError: quiet,
    onSuccess: keep,
    onSettled: refresh,
  })
}

export const useSaveNewsletterTemplate = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  return useMutation({
    mutationFn: async (input: { content: NewsletterEmailDocument; name: string }) =>
      NewsletterTemplateSchema.parse(await api.post(`${ROOT}/templates`, input)),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useDeleteNewsletterTemplate = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  return useMutation({
    mutationFn: (id: string) => api.delete(`${ROOT}/templates/${encodeURIComponent(id)}`, { delete: true }),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useUpdateNewsletterSettings = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  return useMutation({
    mutationFn: async (patch: NewsletterSettingsUpdate) =>
      NewsletterSettingsSchema.parse(await api.put(`${ROOT}/settings`, patch)),
    onError: quiet,
    onSettled: refresh,
  })
}

/** Who follows up on one list's campaigns; null returns it to the team's default. */
export const useSetNewsletterListAgent = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  return useMutation({
    mutationFn: async ({ agentId, listId }: { agentId: string | null; listId: string }) =>
      NewsletterSettingsSchema.parse(await api.put(`${ROOT}/settings/list-agents/${encodeURIComponent(listId)}`, { agentId })),
    onError: quiet,
    onSettled: refresh,
  })
}

/** Lets newsletters reach an address again: removes one row of the team's skip list. */
export const useRemoveNewsletterSuppression = () => {
  const api = useApiClient()
  const refresh = useRefreshNewsletter()
  return useMutation({
    mutationFn: (id: string) => api.delete(`${ROOT}/suppressions/${encodeURIComponent(id)}`, { delete: true }),
    onError: quiet,
    onSettled: refresh,
  })
}
