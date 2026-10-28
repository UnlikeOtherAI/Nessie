import { createApiResponseSchema, ToolGroupEvaluationRecordSchema, ToolGroupEvaluationSelectorSchema,
  ToolGroupEvaluationTrialParamsSchema, ToolGroupEvaluationSuiteSchema,
  ToolGroupEvaluationCampaignCreateSchema, ToolGroupEvaluationCampaignParamsSchema,
  ToolGroupEvaluationCampaignTrialParamsSchema, ToolGroupEvaluationCampaignSchema,
  ToolGroupEvaluationAttemptSchema, ToolGroupEvaluationCampaignListQuerySchema,
  ToolGroupEvaluationCampaignSummarySchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMemo } from 'react'
import type { ApiClient } from '../../lib/api-client'

/** Uses the normal selected-team session client. No credential, endpoint or prompt is accepted by the page tool. */
export const createToolGroupEvaluationTransport = (api: Pick<ApiClient, 'get' | 'getPage' | 'post'>) => {
  const base = '/api/inference/tool-group-evaluations'
  const campaignPath = (campaignId: string) => `${base}/campaigns/${encodeURIComponent(campaignId)}`
  const readLegacy = async (input: unknown) => {
    const { trialId } = ToolGroupEvaluationTrialParamsSchema.parse(input)
    return ToolGroupEvaluationRecordSchema.parse(await api.get(`${base}/trials/${encodeURIComponent(trialId)}`))
  }
  return {
    manifest: () => api.get(`${base}/manifest`),
    suites: async () => ToolGroupEvaluationSuiteSchema.array().parse(await api.get(`${base}/suites`)),
    createCampaign: async (input: unknown) => ToolGroupEvaluationCampaignSchema.parse(await api.post(
      `${base}/campaigns`, ToolGroupEvaluationCampaignCreateSchema.parse(input))),
    campaigns: async (input: unknown) => {
      const query = ToolGroupEvaluationCampaignListQuerySchema.parse(input)
      const search = new URLSearchParams()
      if (query.cursor !== undefined) search.set('cursor', query.cursor)
      if (query.limit !== undefined) search.set('limit', String(query.limit))
      if (query.direction !== undefined) search.set('direction', query.direction)
      const suffix = search.size ? `?${search}` : ''
      return createApiResponseSchema(ToolGroupEvaluationCampaignSummarySchema.array())
        .parse(await api.getPage(`${base}/campaigns${suffix}`))
    },
    campaign: async (input: unknown) => {
      const { campaignId } = ToolGroupEvaluationCampaignParamsSchema.parse(input)
      return ToolGroupEvaluationCampaignSchema.parse(await api.get(campaignPath(campaignId)))
    },
    run: async (input: unknown) => {
      const { campaignId, trialId } = ToolGroupEvaluationCampaignTrialParamsSchema.parse(input)
      return ToolGroupEvaluationAttemptSchema.parse(await api.post(`${campaignPath(campaignId)}/trials`, { trialId }))
    },
    read: async (input: unknown) => {
      const { campaignId, trialId } = ToolGroupEvaluationCampaignTrialParamsSchema.parse(input)
      return ToolGroupEvaluationAttemptSchema.parse(await api.get(
        `${campaignPath(campaignId)}/trials/${encodeURIComponent(trialId)}`))
    },
    legacy: async (input: unknown) => {
      const selector = ToolGroupEvaluationSelectorSchema.parse(input)
      const record = await readLegacy({ trialId: selector.trialId })
      const matches = Object.keys(selector).every(key =>
        selector[key as keyof typeof selector] === record.selector[key as keyof typeof selector])
      if (!matches) {
        throw new Error('The saved receipt does not match this legacy selector.')
      }
      return record
    },
    readLegacy,
  }
}

export const useToolGroupEvaluationTransport = () => {
  const api = useApiClient()
  return useMemo(() => createToolGroupEvaluationTransport(api), [api])
}
