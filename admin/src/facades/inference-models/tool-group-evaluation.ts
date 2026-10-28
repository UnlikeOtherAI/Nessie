import { ToolGroupEvaluationRecordSchema, ToolGroupEvaluationSelectorSchema,
  ToolGroupEvaluationTrialParamsSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMemo } from 'react'
import type { ApiClient } from '../../lib/api-client'

/** Uses the normal selected-team session client. No credential, endpoint or prompt is accepted by the page tool. */
export const createToolGroupEvaluationTransport = (api: Pick<ApiClient, 'get' | 'post'>) => ({
    manifest: () => api.get('/api/inference/tool-group-evaluations/manifest'),
    run: async (input: unknown) => ToolGroupEvaluationRecordSchema.parse(await api.post(
      '/api/inference/tool-group-evaluations/trials', ToolGroupEvaluationSelectorSchema.parse(input))),
    read: async (input: unknown) => {
      const { trialId } = ToolGroupEvaluationTrialParamsSchema.parse(input)
      return ToolGroupEvaluationRecordSchema.parse(await api.get(
        `/api/inference/tool-group-evaluations/trials/${encodeURIComponent(trialId)}`))
    },
})

export const useToolGroupEvaluationTransport = () => {
  const api = useApiClient()
  return useMemo(() => createToolGroupEvaluationTransport(api), [api])
}
